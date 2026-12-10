// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSuggestionList } from './suggestion-list.ts';

function setUp(suggest: (text: string) => Promise<string[]>) {
  const input = document.createElement('input');
  const list = document.createElement('ul');
  list.id = 'test-suggestions';
  document.body.replaceChildren(input, list);
  input.focus();
  const choose = vi.fn();
  const suggestions = createSuggestionList<string>({
    input,
    list,
    suggest,
    draw: (row) => [row],
    choose,
  });
  const type = async (text: string) => {
    input.value = text;
    suggestions.update();
    await vi.advanceTimersByTimeAsync(100);
  };
  return { input, list, suggestions, choose, type };
}

describe('suggestion list', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('shows the answer to the latest text only, and highlights with arrows', async () => {
    let answerFirst: (rows: string[]) => void = () => undefined;
    const app = setUp((text) =>
      text === 'a'
        ? new Promise((resolve) => (answerFirst = resolve))
        : Promise.resolve([`${text}1`, `${text}2`]),
    );
    await app.type('a');
    await app.type('ab');
    answerFirst(['stale']);
    await vi.advanceTimersByTimeAsync(0);
    expect(app.list.textContent).toBe('ab1ab2');
    expect(app.input.getAttribute('aria-expanded')).toBe('true');
    expect(app.suggestions.highlighted()).toBeUndefined();
    app.suggestions.move(1);
    app.suggestions.move(1);
    expect(app.suggestions.highlighted()).toBe('ab2');
    expect(app.input.getAttribute('aria-activedescendant')).toBe(
      'test-suggestions-1',
    );
    app.suggestions.move(1);
    expect(app.suggestions.highlighted()).toBeUndefined();
  });

  it('picks with the mouse and closes', async () => {
    const app = setUp((text) => Promise.resolve([text]));
    await app.type('ann');
    app.list.firstElementChild?.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
    );
    expect(app.choose).toHaveBeenCalledWith('ann');
    expect(app.list.hidden).toBe(true);
    expect(app.suggestions.move(1)).toBe(false);
  });
});
