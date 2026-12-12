import {
  inSpan,
  MATCH_END,
  MATCH_START,
  type MailFolder,
  type MailSearchHit,
  type MailSummary,
  type SearchSpan,
} from '@ariadne/contracts';

/** Most of a kept body's text a search reads; the start says most. */
const BODY_CHARS = 20_000;
/** Characters of text shown before and after the first match. */
const SNIPPET_CONTEXT = 40;

/** A word, its accents included however they are written. */
const WORD = /[\p{L}\p{M}\p{N}_]+/gu;

/** `word` in lower case without accents, so `lea` finds Léa. */
function fold(word: string): string {
  return word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** The folded words of `text`, the way search splits what is typed. */
function words(text: string): string[] {
  return (text.match(WORD) ?? []).map(fold);
}

/** The folded words of a message's subject and sender, then its summary's. */
interface KnownWords {
  header: readonly string[];
  summary: readonly string[];
}

/**
 * Each message's folded words, kept while the message object lives: the
 * store keeps its list between searches, and folding every header and
 * summary again took about 10 ms of a search that matched few (#891).
 */
const knownWords = new WeakMap<MailSummary, KnownWords>();

function wordsOf(message: MailSummary): KnownWords {
  let found = knownWords.get(message);
  if (!found) {
    const { subject, from, summary } = message;
    found = {
      header: [subject, from.name, from.address].flatMap(words),
      summary: words(summary ?? ''),
    };
    knownWords.set(message, found);
  }
  return found;
}

/** Whether every typed word starts a word in one of `found`. */
function hasAll(
  typed: readonly string[],
  ...found: (readonly string[])[]
): boolean {
  return typed.every((word) =>
    found.some((list) => list.some((each) => each.startsWith(word))),
  );
}

/**
 * `text` with each word that starts with a typed word marked, cut to the
 * part around the first one when `cut` is set.
 */
export function markWords(
  text: string,
  typed: readonly string[],
  cut = false,
): string {
  // Mail can hold the marker characters itself: they would fake marks.
  const clean = text.replaceAll(MATCH_START, '').replaceAll(MATCH_END, '');
  let marked = '';
  let at = 0;
  let first = -1;
  for (const match of clean.matchAll(WORD)) {
    const word = match[0];
    const folded = fold(word);
    if (!typed.some((each) => folded.startsWith(each))) continue;
    if (first < 0) first = match.index;
    marked += `${clean.slice(at, match.index)}${MATCH_START}${word}${MATCH_END}`;
    at = match.index + word.length;
  }
  marked += clean.slice(at);
  if (!cut || first < 0) return marked;
  // The first mark starts at `first` in `marked` too: nothing before it moved.
  const start = whole(marked, Math.max(0, first - SNIPPET_CONTEXT), -1);
  const end = whole(
    marked,
    marked.indexOf(MATCH_END, first) + 1 + SNIPPET_CONTEXT,
    1,
  );
  const piece = marked.slice(start, end);
  // A cut must not split a mark: drop an unclosed one at the end.
  const open = piece.lastIndexOf(MATCH_START);
  const shown =
    open > piece.lastIndexOf(MATCH_END) ? piece.slice(0, open) : piece;
  return `${start > 0 ? '…' : ''}${shown.trim()}${end < marked.length ? '…' : ''}`;
}

/** `at`, moved by `step` when it would cut a character such as an emoji in two. */
function whole(text: string, at: number, step: 1 | -1): number {
  const code = text.charCodeAt(at);
  return code >= 0xdc00 && code <= 0xdfff ? at + step : at;
}

/** What a mail search looks for, and where. */
export interface MailQuery extends SearchSpan {
  query: string;
  limit: number;
}

/**
 * Messages in `messages` (the inbox and browsed folders, newest first) that arrived in the
 * query's span with every word of `query` at the start of a word in their
 * subject, sender, triage summary or kept body text (`text`). Those found
 * by subject or sender come first; each group stays newest first. With no
 * words, the newest messages in the span.
 */
export function searchMail(
  messages: readonly MailSummary[],
  { query, limit, ...span }: MailQuery,
  {
    text,
    conversationOf = (id) => id,
    placeOf = () => null,
  }: {
    /** An opened message's text, if the host keeps it. */
    text: (id: number) => string | undefined;
    /** The conversation a message is in: one hit each. */
    conversationOf?: (id: number) => number;
    /** The name of the folder a message is in, null for the inbox. */
    placeOf?: (folder: MailFolder) => string | null;
  },
): MailSearchHit[] {
  const typed = words(query.slice(0, 500));
  const inside = messages.filter((message) => inSpan(message.date, span));
  if (typed.length === 0) {
    if (query.trim()) return [];
    return oncePerConversation(
      inside.map(({ id, folder, from, subject, date, seen }) => ({
        id,
        folder,
        from,
        subject,
        date,
        seen,
        snippet: from.name || from.address,
        place: placeOf(folder),
      })),
      conversationOf,
    ).slice(0, limit);
  }
  const byHeader: MailSearchHit[] = [];
  const byText: MailSearchHit[] = [];
  const headerFound = new Set<number>();
  for (const message of inside) {
    if (headerFound.size >= limit) break;
    const { id, folder, from, subject, date, seen } = message;
    const sender = from.name || from.address;
    const { header, summary } = wordsOf(message);
    const hit = {
      id,
      folder,
      from,
      subject,
      date,
      seen,
      place: placeOf(folder),
    };
    if (hasAll(typed, header)) {
      byHeader.push({ ...hit, snippet: markWords(sender, typed) });
      headerFound.add(conversationOf(id));
      continue;
    }
    if (byText.length >= limit) continue;
    const kept = text(id);
    // Most messages lack a typed word: skip them before any text is cut.
    if (kept === undefined && !hasAll(typed, header, summary)) continue;
    const snippet = textSnippet(message, typed, header, kept);
    if (snippet === undefined) continue;
    byText.push({
      ...hit,
      snippet: snippet ? `${sender}: ${snippet}` : sender,
    });
  }
  return oncePerConversation([...byHeader, ...byText], conversationOf).slice(
    0,
    limit,
  );
}

/**
 * The marked words of a message found by its summary or kept text, or
 * undefined when not every typed word is in it.
 */
function textSnippet(
  { summary }: Pick<MailSummary, 'summary'>,
  typed: readonly string[],
  header: readonly string[],
  kept: string | undefined,
): string | undefined {
  // One line each: the palette shows the snippet on one.
  const body = [summary ?? '', kept?.slice(0, BODY_CHARS) ?? ''].map((part) =>
    part.replace(/\s+/g, ' '),
  );
  if (!hasAll(typed, header, body.flatMap(words))) return undefined;
  const matched = body.find((part) =>
    words(part).some((each) => typed.some((word) => each.startsWith(word))),
  );
  return matched === undefined ? '' : markWords(matched, typed, true);
}

/** The first hit of each conversation, in order. */
function oncePerConversation(
  hits: MailSearchHit[],
  conversationOf: (id: number) => number,
): MailSearchHit[] {
  const seen = new Set<number>();
  return hits.filter((hit) => {
    const conversation = conversationOf(hit.id);
    if (seen.has(conversation)) return false;
    seen.add(conversation);
    return true;
  });
}
