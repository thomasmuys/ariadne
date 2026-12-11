import { MATCH_END, MATCH_START } from '@ariadne/contracts';
import type {
  BrowserState,
  BrowserTab,
} from '../../browser-tabs/browser-state.ts';
import type { BrowserApi } from '../../browser-tabs/channels.ts';
import type { PaletteHit } from '../palette.ts';
import { shortUrl } from './site-menu.ts';
import { newerState, tabLabel } from './tab-display.ts';

/** Said after an open tab's title in the palette. */
const TAB_TAG = 'Tab';

/** Most open tabs the palette lists for one search of every kind. */
export const MAX_TAB_HITS = 5;

/** Longest query word looked for in a tab; longer words are cut. */
const MAX_WORD = 100;

/** Most query words looked for in a tab. */
const MAX_WORDS = 20;

/**
 * Keeps this window's web tabs as main last sent them, for search and the
 * mute commands. Asks once, then follows every change.
 */
export function watchOpenTabs(
  api: Pick<BrowserApi, 'getBrowserState' | 'onBrowserState'>,
): () => BrowserState | undefined {
  let state: BrowserState | undefined;
  api.onBrowserState((next) => {
    state = newerState(state, next);
  });
  api
    .getBrowserState()
    .then((next) => {
      state = newerState(state, next);
    })
    // Search lists no tabs until main sends them; nothing else needs them.
    .catch(() => undefined);
  return () => state;
}

/** The lower-case words of a query, capped, for matching tabs. */
function queryWords(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_WORDS)
    .map((word) => word.slice(0, MAX_WORD));
}

/**
 * `text` with every place one of `words` (lower case) occurs in it marked
 * the way the host marks matches, or undefined when none does.
 */
export function markWords(
  text: string,
  words: readonly string[],
): string | undefined {
  const lower = text.toLowerCase();
  // Lower-casing can change a string's length (İ); then nothing is marked.
  if (lower.length !== text.length) return undefined;
  const marked = Array.from({ length: text.length }, () => false);
  for (const word of words) {
    for (let at = lower.indexOf(word); at >= 0;) {
      marked.fill(true, at, at + word.length);
      at = lower.indexOf(word, at + word.length);
    }
  }
  if (!marked.includes(true)) return undefined;
  let out = '';
  for (let at = 0; at < text.length; at++) {
    const starts = marked[at] && !marked[at - 1];
    const ends = marked[at] && !marked[at + 1];
    out += `${starts ? MATCH_START : ''}${text[at]}${ends ? MATCH_END : ''}`;
  }
  return out;
}

/** What a tab's row says under its title: its address and its sound. */
function tabSnippet(tab: BrowserTab): string {
  const sound = tab.muted ? 'Muted' : tab.audible ? 'Playing sound' : '';
  return [shortUrl(tab.url), sound].filter(Boolean).join(' · ');
}

/** An open tab as a palette row; `words` are marked in its title. */
function tabHit(tab: BrowserTab, words: readonly string[]): PaletteHit {
  const title = tabLabel(tab);
  const titleMatch = markWords(title, words);
  return {
    kind: 'tab',
    id: tab.id,
    title,
    ...(titleMatch ? { titleMatch } : {}),
    snippet: tabSnippet(tab),
    url: tab.url,
    tag: TAB_TAG,
  };
}

/**
 * The open tabs whose title or address holds every word of `query`, those
 * that match by title first, each part in the order of the tab row, up to
 * `most`. No words lists every tab. A new tab that shows nothing is left
 * out: there is nothing in it to find.
 */
export function findTabs(
  state: BrowserState | undefined,
  query: string,
  most: number,
): PaletteHit[] {
  if (!state || most <= 0) return [];
  const words = queryWords(query);
  const byTitle: BrowserTab[] = [];
  const byAddress: BrowserTab[] = [];
  for (const tab of state.tabs) {
    if (!tab.url) continue;
    const title = tabLabel(tab).toLowerCase();
    const both = `${title}\n${tab.url.toLowerCase()}`;
    if (words.every((word) => title.includes(word))) byTitle.push(tab);
    else if (words.every((word) => both.includes(word))) byAddress.push(tab);
  }
  return [...byTitle, ...byAddress]
    .slice(0, most)
    .map((tab) => tabHit(tab, words));
}

/**
 * Puts open tabs first among the web results: before the first bookmark or
 * visited page, or after the rest when there is none. A site that an open
 * tab already shows is left out; its tab stands for it.
 */
export function withTabHits(
  found: readonly PaletteHit[],
  tabs: readonly PaletteHit[],
): PaletteHit[] {
  if (tabs.length === 0) return [...found];
  const open = new Set(tabs.map((tab) => tab.url));
  const rest = found.filter((hit) => hit.kind !== 'site' || !open.has(hit.url));
  const sites = rest.findIndex((hit) => hit.kind === 'site');
  const at = sites === -1 ? rest.length : sites;
  return [...rest.slice(0, at), ...tabs, ...rest.slice(at)];
}
