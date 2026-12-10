import {
  FILE_PART_BYTES,
  fileIdFromUrl,
  UNKNOWN_FILE_TYPE,
  type FileId,
  type StoredFileType,
} from '@ariadne/contracts';

/** Part of a stored file, and what the whole file is, as the host reads it. */
export interface FilePart {
  type: StoredFileType;
  size: number;
  data: Uint8Array<ArrayBuffer>;
}

/** Reads up to `length` bytes of a stored file from `offset`. */
export type ReadFilePart = (
  id: FileId,
  offset: number,
  length: number,
) => Promise<FilePart>;

/**
 * The bytes a `Range: bytes=…` header asks for in a file of `size` bytes,
 * as inclusive offsets; undefined when it asks for none of them. Only one
 * range is served: Chromium's players and PDF viewer ask for one at a time.
 */
export function byteRange(
  header: string,
  size: number,
): { start: number; end: number } | undefined {
  const match = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return undefined;
  const [first, last] = [match[1], match[2]];
  if (!first) {
    // A suffix: the last N bytes.
    const length = Math.min(Number(last), size);
    return length > 0 ? { start: size - length, end: size - 1 } : undefined;
  }
  const start = Number(first);
  const end = last ? Math.min(Number(last), size - 1) : size - 1;
  return start <= end ? { start, end } : undefined;
}

const notFound = () => new Response(null, { status: 404 });

/**
 * Bytes `start` to `end` (inclusive) of a file, read from the host one part
 * at a time as the reader takes them, starting with `first` when that part
 * was read already. A player that seeks elsewhere cancels the rest.
 */
function streamSpan(
  read: (offset: number, length: number) => Promise<FilePart>,
  { start, end }: { start: number; end: number },
  first?: Uint8Array<ArrayBuffer>,
): ReadableStream<Uint8Array<ArrayBuffer>> {
  let next = start;
  const take = (
    controller: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>,
    data: Uint8Array<ArrayBuffer>,
  ) => {
    const chunk = data.subarray(0, end + 1 - next);
    controller.enqueue(chunk);
    next += chunk.length;
    if (next > end) controller.close();
  };
  return new ReadableStream({
    start(controller) {
      if (first) take(controller, first);
    },
    async pull(controller) {
      const part = await read(next, Math.min(FILE_PART_BYTES, end + 1 - next));
      // A file never changes, so a short part means it ends early: stop.
      if (part.data.length === 0) {
        controller.error(new Error('The stored file ended early'));
        return;
      }
      take(controller, part.data);
    },
  });
}

/**
 * Answers a request for an `ariadne-file:` URL from the host's file store.
 * Players and the PDF viewer ask for ranges (`Range`); either way the bytes
 * stream from the host one part at a time, as the reader takes them.
 * Files of unknown type are never served: a page shows them as a card, and
 * only Open hands them to another app.
 */
export async function fileResponse(
  request: Request,
  read: ReadFilePart,
): Promise<Response> {
  // The PDF viewer's settings ride in the fragment, which is not the file's.
  const id = fileIdFromUrl(request.url.split('#')[0] ?? '');
  if (!id || request.method !== 'GET') return notFound();
  const range = request.headers.get('range');
  let first: FilePart;
  try {
    first = await read(id, 0, range ? 1 : FILE_PART_BYTES);
  } catch {
    return notFound();
  }
  if (first.type === UNKNOWN_FILE_TYPE) return notFound();
  const headers = {
    'content-type': first.type,
    // Stored files never change: the same id is always the same bytes.
    'cache-control': 'private, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff',
    'accept-ranges': 'bytes',
  };
  const { size } = first;
  const partOf = (offset: number, length: number) => read(id, offset, length);
  if (!range) {
    const whole = { start: 0, end: size - 1 };
    const body =
      first.data.length >= size
        ? first.data
        : streamSpan(partOf, whole, first.data);
    return new Response(body, {
      headers: { ...headers, 'content-length': String(size) },
    });
  }
  const span = byteRange(range, size);
  if (!span) {
    return new Response(null, {
      status: 416,
      headers: { ...headers, 'content-range': `bytes */${size}` },
    });
  }
  // The whole range asked for: Chromium's players fail to seek when a
  // response holds less, even with the right Content-Range.
  return new Response(streamSpan(partOf, span), {
    status: 206,
    headers: {
      ...headers,
      'content-range': `bytes ${span.start}-${span.end}/${size}`,
      'content-length': String(span.end - span.start + 1),
    },
  });
}
