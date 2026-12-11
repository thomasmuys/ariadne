import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { PdfAnswer, PdfAsk } from './protocol.ts';

/** How long one PDF may take to read before it is given up on. */
export const PDF_READ_MS = 30_000;

/** Most pages read from one PDF. */
export const MAX_PDF_PAGES = 500;

/**
 * The reader's code: next to this module in the repository, and next to
 * the host's bundle (`main.mjs`) in the packaged app, which bundles it apart.
 */
const WORKER_ENTRY = fileURLToPath(
  import.meta.url.endsWith('.ts')
    ? new URL('./worker.ts', import.meta.url)
    : new URL('./pdf-text-worker.mjs', import.meta.url),
);

/** A PDF's text, or why there is none, in words for the model and the user. */
export type PdfText =
  | { text: string; pages: number; read: number; cut: boolean }
  | { problem: string };

/**
 * Reads the text of the PDF in `bytes` in a worker thread of its own, up to
 * `maxChars` and `MAX_PDF_PAGES` pages. A PDF that takes longer than
 * `timeoutMs`, or would take too much memory, is given up on; `signal`
 * stops it too.
 */
export function pdfText(
  bytes: Uint8Array,
  {
    maxChars,
    timeoutMs = PDF_READ_MS,
    signal,
  }: { maxChars: number; timeoutMs?: number; signal?: AbortSignal | undefined },
): Promise<PdfText> {
  const ask: PdfAsk = { bytes, maxChars, maxPages: MAX_PDF_PAGES };
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ problem: 'Stopped before it was read.' });
      return;
    }
    const worker = new Worker(WORKER_ENTRY, {
      workerData: ask,
      // The host's own flags (Vitest's among them) are not for it.
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    });
    let settled = false;
    const end = (answer: PdfText) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      void worker.terminate();
      resolve(answer);
    };
    const stop = () => end({ problem: 'Stopped before it was read.' });
    const timer = setTimeout(
      () => end({ problem: 'It took too long to read.' }),
      timeoutMs,
    );
    signal?.addEventListener('abort', stop, { once: true });
    worker.on('message', (answer: PdfAnswer) => end(fromWorker(answer)));
    worker.on('error', () => end({ problem: 'It could not be read.' }));
    worker.on('exit', () => end({ problem: 'It could not be read.' }));
    // A PDF being read never keeps the host (or a test) alive.
    worker.unref();
  });
}

const PROBLEMS = {
  encrypted: 'It is locked with a password.',
  unreadable: 'It could not be read.',
  empty: 'It has no text to read; it may be scanned pages.',
} as const;

function fromWorker(answer: PdfAnswer): PdfText {
  if ('text' in answer) return answer;
  return { problem: PROBLEMS[answer.error] };
}
