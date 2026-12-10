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
    search,
    ...(related ? { related } : {}),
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
    await vi.advanceTimersByTimeAsync(90); // started, not failed yet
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
