import { MATCH_END, MATCH_START, type MeaningHit } from '@ariadne/contracts';

/*
 * The text side of search by meaning: how an item's text is cut into
 * passages for the model, and how hits are shown.
 */

/** Most words in one passage. The local model reads about 128 tokens. */
const CHUNK_WORDS = 60;

/** Most passages kept for one page, about 6,000 words. */
const MAX_CHUNKS = 100;

/** Longest snippet returned with a hit. */
const SNIPPET_CHARS = 160;

/**
 * Splits an item's text into passages of about `CHUNK_WORDS` words, keeping
 * lines together where they fit. Each passage starts with the title, so a
 * passage deep in a page still knows what the page is about.
 */
export function chunkText(
  title: string,
  text: string,
): { embed: string; text: string }[] {
  const pieces: string[] = [];
  let current: string[] = [];
  const flush = () => {
    if (current.length > 0) pieces.push(current.join(' '));
    current = [];
  };
  for (const line of text.split(/\r\n|[\n\r\u2028\u2029]/)) {
    const words = line.split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    if (current.length + words.length > CHUNK_WORDS) flush();
    for (let i = 0; i < words.length; i += CHUNK_WORDS) {
      const part = words.slice(i, i + CHUNK_WORDS);
      if (current.length + part.length > CHUNK_WORDS) flush();
      current.push(...part);
    }
    if (pieces.length >= MAX_CHUNKS) break;
  }
  flush();
  const heading = title.replace(/\s+/g, ' ').trim();
  if (pieces.length === 0) {
    return heading ? [{ embed: heading, text: '' }] : [];
  }
  return pieces.slice(0, MAX_CHUNKS).map((piece) => ({
    embed: heading ? `${heading}\n${piece}` : piece,
    text: piece,
  }));
}

/** A hit's passage, short and without match markers. */
export function snippet(raw: string): string {
  // Clients read these as match markers; a meaning hit marks no words.
  const text = raw.split(MATCH_START).join('').split(MATCH_END).join('');
  return text.length > SNIPPET_CHARS
    ? `${text.slice(0, SNIPPET_CHARS - 1).trimEnd()}…`
    : text;
}

/** Hits as a short Markdown list, for agents and the AI panel. */
export function meaningHitsText(hits: readonly MeaningHit[]): string {
  return hits
    .map((hit) => {
      const name =
        hit.kind === 'task'
          ? `Task ${hit.key} ${hit.title || 'Untitled'}`
          : `Page ${hit.title || 'Untitled'}`;
      return `- ${name} (id: ${hit.id})${hit.snippet ? `\n  ${hit.snippet}` : ''}`;
    })
    .join('\n');
}
