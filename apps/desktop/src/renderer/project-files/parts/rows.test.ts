// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { placeItems } from './rows.ts';

function item(text: string): HTMLLIElement {
  const li = document.createElement('li');
  li.textContent = text;
  return li;
}

describe('placeItems', () => {
  it('keeps rows that stay, adds new ones and takes out the rest', () => {
    const list = document.createElement('ul');
    const [a, b, c] = [item('a'), item('b'), item('c')];
    list.append(a, b, c);
    const d = item('d');
    placeItems(list, [a, d, c]);
    expect([...list.children].map((li) => li.textContent)).toEqual([
      'a',
      'd',
      'c',
    ]);
    expect(list.children[0]).toBe(a);
    expect(list.children[2]).toBe(c);
    // A row that stays is never taken out, so it keeps the focus.
    const moves = vi.spyOn(list, 'insertBefore');
    const removed = vi.spyOn(c, 'remove');
    placeItems(list, [d, c]);
    expect(list.children[1]).toBe(c);
    expect(moves.mock.calls.some(([node]) => node === c)).toBe(false);
    expect(removed).not.toHaveBeenCalled();
    placeItems(list, [c, d]);
    expect([...list.children]).toEqual([c, d]);
    placeItems(list, []);
    expect(list.children).toHaveLength(0);
  });
});
