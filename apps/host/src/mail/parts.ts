import { MAX_MAIL_ATTACHMENTS } from '@ariadne/contracts';
import type { MailPart, MailSession, MessagePlace } from './imap.ts';
import { oneLine } from './parse.ts';

/*
 * A message's attachments, read from its BODYSTRUCTURE instead of its
 * source: the reader lists every one with its size, however large the
 * message, and opening one fetches only its own MIME part. Everything here
 * comes from the server and the sender, so the walk is bounded.
 */

/** An attachment the reader lists, and where the server keeps it. */
export interface ListedPart {
  name: string;
  /** Its IMAP section, such as `2` or `1.3`. */
  section: string;
  /** Its Content-Transfer-Encoding, in lower case. */
  encoding: string;
  /** Bytes on the server, transfer encoding included. */
  encodedSize: number;
}

/** Bytes asked from the end of a base64 part to learn its exact size. */
export const TAIL_BYTES = 240;

/** Deepest nesting walked; real mail stays far below it. */
const MAX_DEPTH = 32;

/** Parts mailparser shows as the message's text, unless marked attachment. */
const BODY_TYPES = new Set([
  'text/plain',
  'text/html',
  'message/delivery-status',
]);

/** Encodings an embedded message can use and still be read in place. */
const PLAIN_ENCODINGS = new Set(['', '7bit', '8bit', 'binary']);

/**
 * Whether a part is a file rather than text shown in the message, by the
 * rule mailparser used when the reader listed attachments from the source:
 * any disposition but `inline` is an attachment, and so is a part without
 * one that is not text.
 */
function isAttachment(node: MailPart): boolean {
  if (node.disposition === 'inline') return false;
  return node.disposition !== undefined || !BODY_TYPES.has(node.type);
}

/** A forwarded message shown in place, whose parts are listed one by one. */
function readInPlace(node: MailPart): MailPart | undefined {
  if (node.type !== 'message/rfc822' || node.disposition !== 'inline')
    return undefined;
  if (!PLAIN_ENCODINGS.has(node.encoding ?? '')) return undefined;
  return node.childNodes?.[0];
}

const sectionOf = (prefix: string, place: number) =>
  prefix ? `${prefix}.${place}` : String(place);

/**
 * The attachments of a message, in the order the reader lists them. Their
 * place in this list is how the app names one, so the reader and the fetch
 * both take it from here. Sections are worked out from the tree rather than
 * taken from the server, the way RFC 3501 numbers them.
 */
export function listedParts(root: MailPart): ListedPart[] {
  const found: ListedPart[] = [];
  const leaf = (node: MailPart, section: string) => {
    if (!isAttachment(node)) return;
    const name = node.dispositionParameters?.filename ?? node.parameters?.name;
    found.push({
      name: oneLine(name) || 'Attachment',
      section,
      encoding: (node.encoding ?? '').toLowerCase(),
      encodedSize: node.size ?? 0,
    });
  };
  const entity = (node: MailPart, section: string, depth: number): void => {
    if (found.length >= MAX_MAIL_ATTACHMENTS || depth > MAX_DEPTH) return;
    if (node.type.startsWith('multipart/')) {
      (node.childNodes ?? []).forEach((child, at) => {
        entity(child, sectionOf(section, at + 1), depth + 1);
      });
      return;
    }
    const inner = readInPlace(node);
    if (inner) message(inner, section, depth + 1);
    else leaf(node, section || '1');
  };
  // A message's own body is section 1 when it has one part, while the
  // parts of a multipart body are numbered from 1 under its section.
  const message = (node: MailPart, section: string, depth: number) => {
    if (node.type.startsWith('multipart/')) entity(node, section, depth);
    else entity(node, sectionOf(section, 1), depth);
  };
  message(root, '', 0);
  return found.slice(0, MAX_MAIL_ATTACHMENTS);
}

/** The base64 characters in a stretch of a part, line breaks left out. */
function base64Chars(text: string): number {
  return text.replace(/[\s]/g, '').length;
}

/** A size from the encoded size alone, for lines that aren't regular. */
function estimatedBase64(encodedSize: number): number {
  // MIME encoders write 76 characters and a CRLF per line.
  const chars = encodedSize - 2 * Math.floor(encodedSize / 78);
  return Math.floor((chars * 3) / 4);
}

/**
 * A base64 part's decoded size from its encoded size and its last bytes:
 * the padding says how many bytes the last group holds, and the line
 * before the last says how long every line is. Encoders write every line
 * but the last the same length; when the tail shows otherwise, this falls
 * back to an estimate.
 */
export function base64Size(encodedSize: number, tail: Buffer): number {
  const text = tail.toString('latin1').trimEnd();
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  const decoded = (chars: number) =>
    chars % 4 === 0 ? (chars / 4) * 3 - padding : undefined;
  // Everything after the last character: line breaks or spaces.
  const trailing = tail.length - text.length;
  if (tail.length >= encodedSize)
    return decoded(base64Chars(text)) ?? estimatedBase64(encodedSize);
  const last = text.lastIndexOf('\n');
  // No line break near the end: the part is one long line.
  if (last === -1)
    return decoded(encodedSize - trailing) ?? estimatedBase64(encodedSize);
  const lineBreak = text[last - 1] === '\r' ? 2 : 1;
  const before = text.lastIndexOf('\n', last - lineBreak);
  const lineLength = last - lineBreak - before;
  const lastLine = text.length - last - 1;
  const lines = (encodedSize - trailing - lastLine) / (lineLength + lineBreak);
  if (before === -1 || lineLength <= 0 || !Number.isInteger(lines))
    return estimatedBase64(encodedSize);
  return decoded(lines * lineLength + lastLine) ?? estimatedBase64(encodedSize);
}

/**
 * Quoted-printable decoded: `=XX` is a byte, `=` at a line's end joins it
 * to the next. One pass, each step moves on at least one byte.
 */
function decodeQuotedPrintable(raw: Buffer): Buffer {
  const out = Buffer.alloc(raw.length);
  let length = 0;
  for (let at = 0; at < raw.length; at += 1) {
    const byte = raw[at] ?? 0;
    const high = byte === 0x3d ? hexValue(raw[at + 1]) : -1;
    const low = high === -1 ? -1 : hexValue(raw[at + 2]);
    if (byte !== 0x3d) {
      out[length++] = byte;
    } else if (low !== -1) {
      out[length++] = high * 16 + low;
      at += 2;
    } else {
      let end = at + 1;
      while (raw[end] === 0x20 || raw[end] === 0x09) end += 1;
      if (raw[end] === 0x0d && raw[end + 1] === 0x0a) at = end + 1;
      else if (raw[end] === 0x0a) at = end;
      else out[length++] = byte;
    }
  }
  return out.subarray(0, length);
}

/** A hex digit's value, or -1: no string or regex per byte of a large file. */
function hexValue(byte: number | undefined): number {
  if (byte === undefined) return -1;
  if (byte >= 0x30 && byte <= 0x39) return byte - 0x30;
  const lower = byte | 0x20;
  return lower >= 0x61 && lower <= 0x66 ? lower - 0x61 + 10 : -1;
}

/** A part's bytes as the server keeps them, with the encoding taken off. */
export function decodePart(encoding: string, raw: Buffer): Buffer {
  if (encoding === 'base64')
    return Buffer.from(raw.toString('latin1'), 'base64');
  if (encoding === 'quoted-printable') return decodeQuotedPrintable(raw);
  return raw;
}

/**
 * A message's attachments as the reader lists them, with their sizes: one
 * more fetch, for the last bytes of the base64 ones. A quoted-printable
 * part shows its encoded size, a little above the real one.
 */
export async function attachmentList(
  session: MailSession,
  at: MessagePlace,
  structure: MailPart,
): Promise<{ name: string; size: number }[]> {
  const parts = listedParts(structure);
  const ranges = parts
    .filter((part) => part.encoding === 'base64' && part.encodedSize > 0)
    .map(({ section, encodedSize }) => ({
      section,
      start: Math.max(0, encodedSize - TAIL_BYTES),
      length: TAIL_BYTES,
    }));
  // Sizes only: without the tails the list shows estimates, and the
  // message still opens.
  const tails = await session.sections(at, ranges).catch(() => undefined);
  return parts.map(({ name, section, encoding, encodedSize }) => {
    const tail = tails?.get(section);
    return {
      name,
      size:
        encoding === 'base64'
          ? tail
            ? base64Size(encodedSize, tail)
            : estimatedBase64(encodedSize)
          : encodedSize,
    };
  });
}
