import { parentPort, workerData } from 'node:worker_threads';
import { getDocumentProxy } from 'unpdf';
import type { PdfAnswer, PdfAsk } from './protocol.ts';

/*
 * Reads one PDF's text in a worker thread of its own, so a slow or hostile
 * PDF never blocks the host: the host ends the thread when it takes too
 * long. It answers once and ends.
 */

async function read({ bytes, maxChars, maxPages }: PdfAsk): Promise<PdfAnswer> {
  const doc = await getDocumentProxy(bytes, {
    // Text only: no fonts loaded, and quiet about broken parts.
    disableFontFace: true,
    stopAtErrors: false,
    verbosity: 0,
  });
  const pages: string[] = [];
  let size = 0;
  const last = Math.min(doc.numPages, maxPages);
  for (let number = 1; number <= last; number++) {
    const page = await doc.getPage(number);
    const content = await page.getTextContent();
    const words = content.items
      .map((item) =>
        'str' in item ? item.str + (item.hasEOL ? '\n' : '') : '',
      )
      .join('');
    page.cleanup();
    pages.push(words.trim());
    size += words.length;
    if (size >= maxChars) break;
  }
  const joined = pages
    .map((words, i) => `[Page ${i + 1}]\n${words}`)
    .join('\n\n');
  const numPages = doc.numPages;
  await doc.cleanup();
  if (pages.every((words) => !words)) return { error: 'empty' };
  return {
    text: joined.slice(0, maxChars),
    pages: numPages,
    read: pages.length,
    cut: pages.length < numPages || joined.length > maxChars,
  };
}

const port = parentPort;
if (!port) throw new Error('The PDF reader runs as a worker thread.');
read(workerData as PdfAsk).then(
  (answer) => port.postMessage(answer),
  (error: unknown) => {
    const name = error instanceof Error ? error.name : '';
    const answer: PdfAnswer = {
      error: name === 'PasswordException' ? 'encrypted' : 'unreadable',
    };
    port.postMessage(answer);
  },
);
