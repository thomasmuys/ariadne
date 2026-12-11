/**
 * Words that are close to a typed word: the ones it sits inside (`lan` in
 * `planning`) and, for longer words, the ones it starts with one typo
 * (`lanturn` for `lantern`). Pure functions over a `Terms` snapshot, so
 * the rules are tested without a database.
 */

/** The words of a search, as the index splits them: letters and digits. */
export const typedWords = (input: string): string[] =>
  input.match(/[\p{L}\p{N}_]+/gu) ?? [];

/** Most typed words that get near words, so a long paste stays cheap. */
export const MAX_NEAR_WORDS = 8;

/** Typed words shorter than this match only as a word or its start. */
const INSIDE_MIN = 3;

/**
 * Typed words this long or longer also forgive one typo, as Algolia and
 * Typesense do from about five letters: shorter ones find too much.
 */
const TYPO_MIN = 5;

/** Longest typed word looked up, so a pasted run of text costs nothing. */
const NEAR_MAX = 40;

/** Most words one typed word stands for, the most used first. */
export const MAX_NEAR = 20;

/**
 * The words of a search index, sorted as SQLite sorts them, with how many
 * items hold each. `joined` has every term between newlines and `offsets`
 * where each starts in it, so one `indexOf` pass finds the terms a word
 * sits inside; `firsts` keeps where the terms starting with each letter
 * begin and end.
 */
export interface Terms {
  terms: readonly string[];
  docs: Uint32Array;
  joined: string;
  offsets: Uint32Array;
  firsts: ReadonlyMap<string, readonly [number, number]>;
}

/** Builds a `Terms` from sorted terms and their item counts. */
export function termsOf(terms: readonly string[], docs: Uint32Array): Terms {
  const offsets = new Uint32Array(terms.length);
  const firsts = new Map<string, [number, number]>();
  let at = 1;
  terms.forEach((term, index) => {
    offsets[index] = at;
    at += term.length + 1;
    const first = firstLetter(term);
    const range = firsts.get(first);
    if (range) range[1] = index + 1;
    else firsts.set(first, [index, index + 1]);
  });
  return { terms, docs, joined: `\n${terms.join('\n')}\n`, offsets, firsts };
}

const firstLetter = (word: string): string =>
  String.fromCodePoint(word.codePointAt(0) ?? 0);

/**
 * A typed word as the index stores it: lower case, accents taken off
 * (`remove_diacritics 2`). Undefined for words near-matching leaves alone:
 * with digits or `_` (a number with a typo is another number), too short
 * or too long.
 */
export function foldWord(word: string): string | undefined {
  if (word.length < INSIDE_MIN || word.length > NEAR_MAX) return undefined;
  if (/[\p{N}_]/u.test(word)) return undefined;
  return word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Whether `word` from `from` is the start of `term` from `at`. */
function startsAt(term: string, at: number, word: string, from: number) {
  if (term.length - at < word.length - from) return false;
  for (let i = from; i < word.length; i++) {
    if (word.charCodeAt(i) !== term.charCodeAt(at + i - from)) return false;
  }
  return true;
}

/**
 * Whether `word` is the start of `term` but for one typo: a wrong, extra
 * or missing letter, or two letters swapped. False when it is the start
 * of `term` as typed, which the index finds itself.
 */
export function isNearStart(word: string, term: string): boolean {
  let i = 0;
  while (
    i < word.length &&
    i < term.length &&
    word.charCodeAt(i) === term.charCodeAt(i)
  ) {
    i++;
  }
  if (i === word.length) return false;
  // `term` ended first: one letter too many at the end.
  if (i === term.length) return word.length - i === 1;
  return (
    startsAt(term, i + 1, word, i + 1) ||
    startsAt(term, i, word, i + 1) ||
    startsAt(term, i + 1, word, i) ||
    (word.charCodeAt(i) === term.charCodeAt(i + 1) &&
      word.charCodeAt(i + 1) === term.charCodeAt(i) &&
      startsAt(term, i + 2, word, i + 2))
  );
}

/** The index of the term holding `joined[at]`, by its offset. */
function termAt(offsets: Uint32Array, at: number): number {
  let low = 0;
  let high = offsets.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((offsets[middle] ?? 0) <= at) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * The terms `word` (folded) also stands for, besides the ones it starts:
 * those it sits inside, and from `TYPO_MIN` letters those it starts with
 * one typo. A typo in the first letter doesn't count (Algolia counts it as
 * two), which keeps the look to the terms with that letter. At most
 * `MAX_NEAR`, the ones most items hold first.
 */
export function nearTerms(word: string, list: Terms): string[] {
  const found = new Set<number>();
  const { terms, joined, offsets } = list;
  for (let at = joined.indexOf(word); at !== -1;) {
    const index = termAt(offsets, at);
    // Not at the term's start: the index finds those as typed.
    if (at !== offsets[index]) found.add(index);
    at = joined.indexOf(word, at + 1);
  }
  if (word.length >= TYPO_MIN) {
    const [start, end] = list.firsts.get(firstLetter(word)) ?? [0, 0];
    for (let index = start; index < end; index++) {
      if (isNearStart(word, terms[index] ?? '')) found.add(index);
    }
  }
  return [...found]
    .sort((a, b) => (list.docs[b] ?? 0) - (list.docs[a] ?? 0) || a - b)
    .slice(0, MAX_NEAR)
    .map((index) => terms[index] ?? '');
}

/**
 * `input` as an FTS5 query that also finds near words: each typed word as
 * itself or the start of a word, or any of its `nearTerms`. Undefined when
 * no word has a near word, so the plain search already found everything.
 */
export function widerQuery(
  input: string,
  list: Terms | undefined,
): string | undefined {
  if (!list) return undefined;
  const parts = typedWords(input).map((word, index) => {
    const folded = index < MAX_NEAR_WORDS ? foldWord(word) : undefined;
    const near = folded ? nearTerms(folded, list) : [];
    const quoted = near.map((term) => `"${term.replaceAll('"', '""')}"`);
    return near.length === 0
      ? { query: `"${word}"*`, near: false }
      : { query: `("${word}"* OR ${quoted.join(' OR ')})`, near: true };
  });
  return parts.some((part) => part.near)
    ? parts.map((part) => part.query).join(' AND ')
    : undefined;
}

/**
 * `exact` hits first, then `wider` ones they don't hold, up to `limit`:
 * words as typed rank before near words.
 */
export function rankedAfter<T extends { id: string }>(
  exact: T[],
  wider: T[],
  limit: number,
): T[] {
  const found = new Set(exact.map((hit) => hit.id));
  return [...exact, ...wider.filter((hit) => !found.has(hit.id))].slice(
    0,
    limit,
  );
}
