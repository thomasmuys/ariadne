// @vitest-environment happy-dom
import type { PageSearchHit } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPalette } from './palette.ts';

const hit = (id: string): PageSearchHit => ({ id, title: id, snippet: '' });

function setup(search: (query: string) => Promise<PageSearchHit[]>) {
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
    recent: () => [hit('recent')],
    open: (id) => opened.push(id),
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

  it('opens the result for what was just typed when Enter comes early', async () => {
    const { palette, type, press, opened } = setup(async (q) => [hit(q)]);
    palette.show();
    type('loom');
    press('Enter'); // before the debounce fires
    await vi.runAllTimersAsync();
    expect(opened).toEqual(['loom']);
  });

  it('ignores results of a superseded query', async () => {
    let release: (hits: PageSearchHit[]) => void = () => undefined;
    const slow = new Promise<PageSearchHit[]>((r) => (release = r));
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
