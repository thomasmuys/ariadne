/** Most words a history or bookmark search matches; the rest are ignored. */
export const MAX_SEARCH_WORDS = 8;

/** Text without case or accents, so `elan` finds `Élan`. */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** The words of a search, folded, each once. */
export function searchWords(query: string): string[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return [...new Set(words)].slice(0, MAX_SEARCH_WORDS);
}

/** What a search matches a site by: its title and address, folded. */
export function searchText(title: string, url: string): string {
  return fold(`${title} ${url}`);
}

/**
 * `AND` terms that need every word, bound in order, in the row's folded
 * title and address (`search_text`, written with the row).
 */
export function wordTerms(words: readonly string[]): string {
  return words.map(() => ' AND instr(search_text, ?) > 0').join('');
}
