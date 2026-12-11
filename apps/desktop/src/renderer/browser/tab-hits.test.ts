import { describe, expect, it } from 'vitest';
import type {
  BrowserState,
  BrowserTab,
} from '../../browser-tabs/browser-state.ts';
import type { PaletteHit } from '../palette.ts';
import { findTabs, markWords, withTabHits } from './tab-hits.ts';

const tab = (id: string, change: Partial<BrowserTab>) =>
  ({
    id,
    url: '',
    title: '',
    audible: false,
    muted: false,
    ...change,
  }) as BrowserTab;

const state = (...tabs: BrowserTab[]): BrowserState => ({
  version: 1,
  tabs,
  activeId: tabs[0]?.id,
});

const S = '\u0002';
const E = '\u0003';

describe('markWords', () => {
  it('marks every place a word occurs, joining marks that touch', () => {
    expect(markWords('Godot docs: godot', ['godot'])).toBe(
      `${S}Godot${E} docs: ${S}godot${E}`,
    );
    expect(markWords('Soundtrack', ['sound', 'track'])).toBe(
      `${S}Soundtrack${E}`,
    );
    expect(markWords('News', ['radio'])).toBeUndefined();
  });

  it('marks nothing where lower case changes the length', () => {
    expect(markWords('İstanbul', ['stan'])).toBeUndefined();
  });
});

describe('findTabs', () => {
  const tabs = state(
    tab('a', { url: 'https://radio.example/live', title: 'Morning show' }),
    tab('b', { url: 'https://news.example/', title: 'Radio news' }),
    tab('c', { url: '', title: '' }),
    tab('d', { url: 'https://video.example/', title: '', muted: true }),
  );

  it('finds tabs by title first, then by address, in row order', () => {
    expect(findTabs(tabs, 'radio', 5).map((hit) => hit.id)).toEqual(['b', 'a']);
    expect(findTabs(tabs, 'RADIO live', 5).map((hit) => hit.id)).toEqual(['a']);
    expect(findTabs(tabs, 'radio', 1).map((hit) => hit.id)).toEqual(['b']);
  });

  it('lists every tab with a page when no words are given', () => {
    expect(findTabs(tabs, '  ', 50).map((hit) => hit.id)).toEqual([
      'a',
      'b',
      'd',
    ]);
    expect(findTabs(undefined, '', 50)).toEqual([]);
  });

  it('shows a tab as a row: its title or host, its address and its sound', () => {
    const [hit] = findTabs(tabs, 'video', 5);
    expect(hit).toEqual({
      kind: 'tab',
      id: 'd',
      title: 'video.example',
      titleMatch: `${S}video${E}.example`,
      snippet: 'video.example · Muted',
      url: 'https://video.example/',
      tag: 'Tab',
    });
  });
});

describe('withTabHits', () => {
  const hit = (kind: PaletteHit['kind'], id: string, url?: string) =>
    ({
      kind,
      id,
      title: id,
      snippet: '',
      ...(url ? { url } : {}),
    }) as PaletteHit;

  it('puts tabs before the sites, leaving out sites a tab already shows', () => {
    const found = [
      hit('page', 'p'),
      hit('site', 's1', 'https://a.example/'),
      hit('site', 's2', 'https://b.example/'),
    ];
    const tabs = [hit('tab', 't', 'https://a.example/')];
    expect(withTabHits(found, tabs).map((each) => each.id)).toEqual([
      'p',
      't',
      's2',
    ]);
  });

  it('puts tabs last when nothing else is from the web', () => {
    const found = [hit('page', 'p'), hit('mail', 'm')];
    expect(
      withTabHits(found, [hit('tab', 't', 'https://a.example/')]).map(
        (each) => each.id,
      ),
    ).toEqual(['p', 'm', 't']);
    expect(withTabHits(found, [])).toEqual(found);
  });
});
