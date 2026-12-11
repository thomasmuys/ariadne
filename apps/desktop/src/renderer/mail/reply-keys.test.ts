// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listenForReplyKeys } from './reply-keys.ts';

afterEach(() => document.body.replaceChildren());

function setUp() {
  const area = document.createElement('div');
  const card = document.createElement('li');
  card.dataset['messageId'] = '4';
  const head = document.createElement('button');
  const field = document.createElement('textarea');
  card.append(head);
  area.append(card, field);
  document.body.append(area);
  const answer = vi.fn();
  listenForReplyKeys(area, answer);
  const press = (target: HTMLElement, init: KeyboardEventInit) =>
    target.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, ...init }),
    );
  return { area, head, field, answer, press };
}

describe('reply keys', () => {
  it('answers the message whose card has the keyboard, else the newest', () => {
    const t = setUp();
    t.press(t.head, { key: 'a' });
    expect(t.answer).toHaveBeenLastCalledWith('replyAll', 4);
    t.press(t.area, { key: 'R' });
    expect(t.answer).toHaveBeenLastCalledWith('reply', undefined);
    t.press(t.area, { key: 'f' });
    expect(t.answer).toHaveBeenLastCalledWith('forward', undefined);
  });

  it('leaves typing, held keys and shortcuts alone', () => {
    const t = setUp();
    t.press(t.field, { key: 'r' });
    t.press(t.head, { key: 'r', ctrlKey: true });
    t.press(t.head, { key: 'r', repeat: true });
    t.press(t.head, { key: 'x' });
    expect(t.answer).not.toHaveBeenCalled();
  });
});
