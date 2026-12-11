import type { TextHit } from '@ariadne/contracts';

/** A piece of a found line: matched words are `match`. */
export interface LinePart {
  text: string;
  match: boolean;
}

/**
 * A found line split into plain and matched pieces, without its leading
 * indentation. Marks out of order, overlapping or past the end are
 * clamped, so a bad answer can never repeat or lose text.
 */
export function lineParts(hit: Pick<TextHit, 'text' | 'marks'>): LinePart[] {
  const indent = hit.text.length - hit.text.trimStart().length;
  const text = hit.text.slice(indent);
  const parts: LinePart[] = [];
  let at = 0;
  const marks = [...hit.marks].sort((a, b) => a.start - b.start);
  for (const mark of marks) {
    const start = Math.max(at, mark.start - indent);
    const end = Math.min(text.length, mark.end - indent);
    if (end <= start) continue;
    if (start > at) parts.push({ text: text.slice(at, start), match: false });
    parts.push({ text: text.slice(start, end), match: true });
    at = end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), match: false });
  return parts;
}
