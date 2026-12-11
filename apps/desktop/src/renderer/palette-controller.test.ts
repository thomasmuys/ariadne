// @vitest-environment happy-dom
import type { MeaningResult } from '@ariadne/contracts';
import { createPalette, pageHit, type PaletteHit } from './palette.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hit = (id: string): PaletteHit => pageHit({ id, title: id, snippet: '' });

function setup(
  search: (query: string) => Promise<PaletteHit[]>,
  related?: (query: string) => Promise<MeaningResult>,
) {
  document.body.innerHTML = `
    <button id="before">before</button>
    <div id="palette" hidden><div><input id="q" /><ul id="list"></ul></div></div>`;
  const opened: string[] = [];
  const errors: unknown[] = [];
  const palette = createPalette({
    root: document.querySelector<HTMLElement>('#palette')!,
    input: document.querySelector<HTMLInputElement>('#q')!,
    list: document.querySelector<HTMLUListElement>('#list')!,
    // These tests type words alone: no filter bar.
    search: (query) => search(query.words),
    ...(related ? { related: (query) => related(query.words) } : {}),
    recent: () => [hit('recent')],
    pageIcon: (id) => (id === 'design' ? '🎮' : ''),
    open: (found) => opened.push(found.id),
    onError: (error) => errors.push(error),
  });
  const input = document.querySelector<HTMLInputElement>('#q')!;
  const type = (text: string) => {
    input.value = text;
    input.dispatchEvent(new Event('input'));
  };
  const press = (key: string) =>
    input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  return { palette, input, opened, errors, type, press };
}

const titles = () =>
  [...document.querySelectorAll('#list [role=option]')].map(
    (li) => li.textContent,
  );

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('palette', () => {
  it('lists recent pages first, then search results', async () => {
    const { palette, type } = setup(async (q) => [hit(`found ${q}`)]);
    palette.show();
    expect(titles()).toEqual(['recent']);
    type('loom');
    await vi.advanceTimersByTimeAsync(100);
    expect(titles()).toEqual(['found loom']);
  });

  it('shows words soon after a key, and asks by meaning after a pause', async () => {
    const asked: string[] = [];
    const { palette, type } = setup(
      async (q) => [hit(`found ${q}`)],
      (q) => {
        asked.push(q);
        const none: MeaningResult = { hits: [], state: 'ready' };
        return Promise.resolve(none);
      },
    );
    palette.show();
    type('harb');
    await vi.advanceTimersByTimeAsync(30);
    expect(titles()).toEqual(['found harb']);
    type('harbo');
    await vi.advanceTimersByTimeAsync(30);
    type('harbou');
    await vi.advanceTimersByTimeAsync(200);
    expect(titles()).toEqual(['found harbou']);
    expect(asked).toEqual(['harbou']);
  });

  it('marks a page with its icon, hidden from screen readers', async () => {
    const { palette, type } = setup(async (q) => [hit(q)]);
    palette.show();
    type('design');
    await vi.advanceTimersByTimeAsync(100);
    const mark = document.querySelector('#list .page-icon')!;
    expect(mark.textContent).toBe('🎮');
    expect(mark.getAttribute('aria-hidden')).toBe('true');
    expect(mark.parentElement?.textContent).toBe('🎮design');
  });

  it('opens the result for what was just typed when Enter comes early', async () => {
    const { palette, type, press, opened } = setup(async (q) => [hit(q)]);
    palette.show();
    type('loom');
    press('Enter'); // before the debounce fires
    await vi.runAllTimersAsync();
    expect(opened).toEqual(['loom']);
  });

  it('ignores results of a superseded query', async () => {
    let release: (hits: PaletteHit[]) => void = () => undefined;
    const slow = new Promise<PaletteHit[]>((r) => (release = r));
    const { palette, type } = setup((q) =>
      q === 'old' ? slow : Promise.resolve([hit(q)]),
    );
    palette.show();
    type('old');
    await vi.advanceTimersByTimeAsync(100);
    type('new');
    await vi.advanceTimersByTimeAsync(100);
    release([hit('old')]);
    await vi.runAllTimersAsync();
    expect(titles()).toEqual(['new']);
  });

  it('moves with arrow keys and closes on Escape, returning focus', async () => {
    const { palette, type, press, opened } = setup(async () => [
      hit('a'),
      hit('b'),
    ]);
    const before = document.querySelector<HTMLButtonElement>('#before')!;
    before.focus();
    palette.show();
    type('x');
    await vi.advanceTimersByTimeAsync(100);
    press('ArrowDown');
    press('Enter');
    await vi.runAllTimersAsync();
    expect(opened).toEqual(['b']);

    palette.show();
    before.focus();
    palette.show();
    press('Escape');
    expect(document.querySelector<HTMLElement>('#palette')!.hidden).toBe(true);
  });

  it('reports errors only for the current query', async () => {
    const { palette, type, errors } = setup((q) =>
      q === 'bad'
        ? Promise.reject(new Error('down'))
        : new Promise((_, reject) =>
            setTimeout(() => reject(new Error('late')), 50),
          ),
    );
    palette.show();
    type('bad');
    await vi.advanceTimersByTimeAsync(100);
    expect(errors).toHaveLength(1);
    palette.hide();
    palette.show();
    type('slow');
    await vi.advanceTimersByTimeAsync(50); // started, not failed yet
    palette.hide();
    await vi.runAllTimersAsync();
    expect(errors).toHaveLength(1);
  });
});

describe('palette with search by meaning', () => {
  const meaning = (id: string) => ({
    kind: 'page' as const,
    id,
    title: id,
    snippet: '',
    score: 0.4,
  });

  it('shows word matches first and adds related ones when they arrive', async () => {
    let release: (result: MeaningResult) => void = () => undefined;
    const { palette, type } = setup(
      async (q) => [hit(q)],
      () => new Promise((resolve) => (release = resolve)),
    );
    palette.show();
    type('enemy spawning');
    await vi.advanceTimersByTimeAsync(100);
    expect(titles()).toEqual(['enemy spawning']);

    release({ hits: [meaning('waves')], state: 'ready' });
    await vi.advanceTimersByTimeAsync(0);
    expect(titles()).toEqual(['enemy spawning', 'wavesRelated']);
  });

  it('does not make Enter wait for related matches', async () => {
    const { palette, type, press, opened } = setup(
      async (q) => [hit(q)],
      () => new Promise(() => undefined),
    );
    palette.show();
    type('loom');
    press('Enter');
    await vi.advanceTimersByTimeAsync(100);
    expect(opened).toEqual(['loom']);
  });

  it('says when related matches are not ready, and skips short queries', async () => {
    const related = vi.fn(async () => ({
      hits: [],
      state: 'preparing' as const,
    }));
    const { palette, type } = setup(async () => [], related);
    palette.show();
    type('T-12');
    await vi.advanceTimersByTimeAsync(100);
    expect(related).not.toHaveBeenCalled();
    type('waves');
    await vi.advanceTimersByTimeAsync(100);
    expect(document.querySelector('.palette-note')?.textContent).toBe(
      'Related results appear once the search model is ready.',
    );
  });

  it('drops related matches for an older query', async () => {
    let release: (result: MeaningResult) => void = () => undefined;
    const { palette, type } = setup(
      async (q) => [hit(q)],
      () => new Promise((resolve) => (release = resolve)),
    );
    palette.show();
    type('waves');
    await vi.advanceTimersByTimeAsync(100);
    const first = release;
    type('bread');
    await vi.advanceTimersByTimeAsync(100);
    first({ hits: [meaning('old')], state: 'ready' });
    await vi.advanceTimersByTimeAsync(0);
    expect(titles()).toEqual(['bread']);
  });
});

describe('palette with commands', () => {
  const command: PaletteHit = {
    kind: 'command',
    id: 'theme.dark',
    title: 'Switch to dark theme',
    snippet: '',
    shortcut: 'Ctrl D',
  };

  it('shows a command with its key, and gives focus back when it runs', async () => {
    const { palette, type, press, opened } = setup(async () => [command]);
    const before = document.querySelector<HTMLButtonElement>('#before')!;
    before.focus();
    palette.show();
    type('> dark');
    await vi.advanceTimersByTimeAsync(100);
    const row = document.querySelector('#list [role=option]')!;
    expect(row.querySelector('kbd')!.textContent).toBe('Ctrl D');
    press('Enter');
    await vi.runAllTimersAsync();
    expect(opened).toEqual(['theme.dark']);
    expect(document.activeElement).toBe(before);
  });

  it('says when no command matches', async () => {
    const { palette, type } = setup(async () => []);
    palette.show();
    type('>zzz');
    await vi.advanceTimersByTimeAsync(100);
    expect(document.querySelector('.palette-empty')!.textContent).toBe(
      'No commands match',
    );
  });
});

describe('palette with lines inside files', () => {
  const file = (id: string): PaletteHit => ({
    kind: 'file',
    id,
    title: id,
    snippet: '',
    path: id,
    tag: 'In files',
  });

  it('adds file lines after word matches and before related ones, whichever comes first', async () => {
    let releaseFiles: (hits: PaletteHit[]) => void = () => undefined;
    let releaseMeaning: (result: MeaningResult) => void = () => undefined;
    document.body.innerHTML = `
      <div id="palette" hidden><div><input id="q" /><ul id="list"></ul></div></div>`;
    const opened: string[] = [];
    const palette = createPalette({
      root: document.querySelector<HTMLElement>('#palette')!,
      input: document.querySelector<HTMLInputElement>('#q')!,
      list: document.querySelector<HTMLUListElement>('#list')!,
      search: async (q) => [hit(q.words)],
      related: () => new Promise((resolve) => (releaseMeaning = resolve)),
      files: () => new Promise((resolve) => (releaseFiles = resolve)),
      recent: () => [],
      pageIcon: () => '',
      open: (found) => opened.push(found.id),
      onError: () => undefined,
    });
    const input = document.querySelector<HTMLInputElement>('#q')!;
    const press = (key: string) =>
      input.dispatchEvent(new KeyboardEvent('keydown', { key }));
    palette.show();
    input.value = 'spawn';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(100);
    expect(titles()).toEqual(['spawn']);

    releaseMeaning({
      hits: [
        { kind: 'page', id: 'waves', title: 'waves', snippet: '', score: 1 },
      ],
      state: 'ready',
    });
    await vi.advanceTimersByTimeAsync(0);
    // The user moves to the related row before the file lines arrive.
    press('ArrowDown');
    releaseFiles([file('Director.cs:42')]);
    await vi.advanceTimersByTimeAsync(0);
    expect(titles()).toEqual([
      'spawn',
      'Director.cs:42In files',
      'wavesRelated',
    ]);
    press('Enter');
    await vi.advanceTimersByTimeAsync(0);
    expect(opened).toEqual(['waves']);
  });

  it('drops file lines for an older query, and never asks when there is nowhere to look', async () => {
    const releases: ((hits: PaletteHit[]) => void)[] = [];
    const files = vi.fn(({ words }: { words: string }) =>
      words === 'ab'
        ? undefined
        : new Promise<PaletteHit[]>((resolve) => releases.push(resolve)),
    );
    document.body.innerHTML = `
      <div id="palette" hidden><div><input id="q" /><ul id="list"></ul></div></div>`;
    const palette = createPalette({
      root: document.querySelector<HTMLElement>('#palette')!,
      input: document.querySelector<HTMLInputElement>('#q')!,
      list: document.querySelector<HTMLUListElement>('#list')!,
      search: async (q) => [hit(q.words)],
      files,
      recent: () => [],
      pageIcon: () => '',
      open: () => undefined,
      onError: () => undefined,
    });
    const input = document.querySelector<HTMLInputElement>('#q')!;
    const type = async (text: string) => {
      input.value = text;
      input.dispatchEvent(new Event('input'));
      await vi.advanceTimersByTimeAsync(100);
    };
    palette.show();
    await type('ab');
    await type('waves');
    await type('bread');
    releases[0]!([file('old.cs:1')]);
    await vi.advanceTimersByTimeAsync(0);
    expect(titles()).toEqual(['bread']);
    releases[1]!([file('new.cs:1')]);
    await vi.advanceTimersByTimeAsync(0);
    expect(titles()).toEqual(['bread', 'new.cs:1In files']);
  });
});

describe('palette with only lines inside files', () => {
  it('makes the first file line active when nothing else was found', async () => {
    document.body.innerHTML = `
      <div id="palette" hidden><div><input id="q" /><ul id="list"></ul></div></div>`;
    const opened: string[] = [];
    const file = (id: string): PaletteHit => ({
      kind: 'file',
      id,
      title: id,
      snippet: '',
      path: id,
      tag: 'In files',
    });
    const palette = createPalette({
      root: document.querySelector<HTMLElement>('#palette')!,
      input: document.querySelector<HTMLInputElement>('#q')!,
      list: document.querySelector<HTMLUListElement>('#list')!,
      search: async () => [],
      files: async () => [file('a.cs:1'), file('b.cs:2')],
      recent: () => [],
      pageIcon: () => '',
      open: (found) => opened.push(found.id),
      onError: () => undefined,
    });
    const input = document.querySelector<HTMLInputElement>('#q')!;
    palette.show();
    input.value = 'SpawnWave';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(100);
    expect(input.getAttribute('aria-activedescendant')).toBe('palette-hit-0');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(opened).toEqual(['a.cs:1']);
  });
});
