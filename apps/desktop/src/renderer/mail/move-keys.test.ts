// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listenForMoveKeys, moveKeyOf } from './move-keys.ts';

afterEach(() => document.body.replaceChildren());

const keydown = (key: string, init: KeyboardEventInit = {}) =>
  new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });

/** `event` as if pressed on `target`. */
function on(target: HTMLElement, event: KeyboardEvent): KeyboardEvent {
  if (!target.isConnected) document.body.append(target);
  Object.defineProperty(event, 'target', { value: target });
  return event;
}

function setUp() {
  const area = document.createElement('section');
  const row = (id: number) => {
    const button = document.createElement('button');
    button.dataset['mailId'] = String(id);
    return button;
  };
  const rows = [row(3), row(2), row(1)];
  const pane = document.createElement('section');
  const card = document.createElement('button');
  const reply = document.createElement('section');
  reply.className = 'mail-reply';
  const send = document.createElement('button');
  reply.append(send);
  pane.append(card, reply);
  const folder = document.createElement('button');
  area.append(folder, ...rows, pane);
  document.body.append(area);
  let openId: number | undefined;
  const options = {
    area,
    listed: () => [3, 2, 1],
    openId: () => openId,
    inReader: (node: HTMLElement) => pane.contains(node),
    focusRow: vi.fn(() => true),
    focusList: vi.fn(() => true),
    open: vi.fn((id: number) => (openId = id)),
    focusOpen: vi.fn(() => openId !== undefined),
    compose: vi.fn(),
    search: vi.fn(),
  };
  listenForMoveKeys(options);
  const press = (target: HTMLElement, key: string, init?: KeyboardEventInit) =>
    target.dispatchEvent(keydown(key, init));
  return {
    options,
    rows,
    card,
    send,
    folder,
    press,
    open: (id: number) => (openId = id),
  };
}

describe('Mail move keys', () => {
  it('reads J, K, O, C, / and Escape, and Enter only on a row', () => {
    const row = document.createElement('button');
    row.dataset['mailId'] = '1';
    expect(moveKeyOf(on(row, keydown('J')))).toBe('next');
    expect(moveKeyOf(on(row, keydown('k')))).toBe('previous');
    expect(moveKeyOf(on(row, keydown('Enter')))).toBe('open');
    expect(moveKeyOf(on(row, keydown('Enter', { shiftKey: true })))).toBe(
      undefined,
    );
    const other = document.createElement('button');
    expect(moveKeyOf(on(other, keydown('Enter')))).toBeUndefined();
    expect(moveKeyOf(on(other, keydown('o')))).toBe('open');
    expect(moveKeyOf(on(other, keydown('c')))).toBe('compose');
    expect(moveKeyOf(on(other, keydown('/')))).toBe('search');
    expect(moveKeyOf(on(other, keydown('Escape')))).toBe('back');
  });

  it('leaves keys alone in fields, pickers, menus and dialogs, or held with Ctrl', () => {
    const textarea = document.createElement('textarea');
    expect(moveKeyOf(on(textarea, keydown('j')))).toBeUndefined();
    const input = document.createElement('input');
    expect(moveKeyOf(on(input, keydown('Escape')))).toBeUndefined();
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    const item = document.createElement('button');
    menu.append(item);
    expect(moveKeyOf(on(menu, keydown('j')))).toBeUndefined();
    const dialog = document.createElement('dialog');
    const inDialog = document.createElement('button');
    dialog.append(inDialog);
    document.body.append(dialog);
    expect(moveKeyOf(on(inDialog, keydown('Escape')))).toBeUndefined();
    const picker = document.createElement('button');
    picker.className = 'picker';
    expect(moveKeyOf(on(picker, keydown('k')))).toBeUndefined();
    const opener = document.createElement('button');
    opener.setAttribute('aria-haspopup', 'menu');
    opener.setAttribute('aria-expanded', 'true');
    expect(moveKeyOf(on(opener, keydown('j')))).toBeUndefined();
    const button = document.createElement('button');
    expect(moveKeyOf(on(button, keydown('j', { ctrlKey: true })))).toBe(
      undefined,
    );
    expect(moveKeyOf(on(button, keydown('J', { shiftKey: true })))).toBe(
      undefined,
    );
    expect(moveKeyOf(on(button, keydown('/', { shiftKey: true })))).toBe(
      'search',
    );
    const taken = on(button, keydown('Escape'));
    taken.preventDefault();
    expect(moveKeyOf(taken)).toBeUndefined();
  });

  it('moves between rows on a row, and opens the next one in the conversation', () => {
    const t = setUp();
    t.press(t.rows[0] as HTMLElement, 'j');
    expect(t.options.focusRow).toHaveBeenLastCalledWith(2);
    // A held K keeps moving along the rows.
    t.press(t.rows[1] as HTMLElement, 'k', { repeat: true });
    expect(t.options.focusRow).toHaveBeenLastCalledWith(3);
    // Past the end, nothing moves.
    t.press(t.rows[2] as HTMLElement, 'j');
    expect(t.options.focusRow).toHaveBeenCalledTimes(2);

    // Nothing open: J goes to the list.
    t.press(t.card, 'j');
    expect(t.options.focusList).toHaveBeenCalledOnce();
    t.open(2);
    t.press(t.card, 'j');
    expect(t.options.open).toHaveBeenLastCalledWith(1);
    // Held, it would open one conversation after another.
    t.press(t.card, 'k', { repeat: true });
    expect(t.options.open).toHaveBeenCalledOnce();
    // Outside the list and the conversation, J goes to the list.
    t.press(t.folder, 'j');
    expect(t.options.focusList).toHaveBeenCalledTimes(2);
    expect(t.options.open).toHaveBeenCalledOnce();
  });

  it('leaves a reply form open: only Escape counts there', () => {
    const t = setUp();
    t.open(2);
    for (const key of ['j', 'k', 'o', 'c', '/']) t.press(t.send, key);
    expect(t.options.open).not.toHaveBeenCalled();
    expect(t.options.focusOpen).not.toHaveBeenCalled();
    expect(t.options.compose).not.toHaveBeenCalled();
    expect(t.options.search).not.toHaveBeenCalled();
    t.press(t.send, 'Escape');
    expect(t.options.focusList).toHaveBeenCalledOnce();
  });

  it('opens a row with Enter or O, goes back with Escape, writes with C and searches with /', () => {
    const t = setUp();
    t.press(t.rows[1] as HTMLElement, 'Enter');
    expect(t.options.open).toHaveBeenLastCalledWith(2);
    t.press(t.rows[0] as HTMLElement, 'o');
    expect(t.options.open).toHaveBeenLastCalledWith(3);
    t.press(t.card, 'o');
    expect(t.options.focusOpen).toHaveBeenCalledOnce();
    t.press(t.card, 'Escape');
    expect(t.options.focusList).toHaveBeenCalledOnce();
    // Already in the list, Escape is left for others.
    expect(t.press(t.rows[0] as HTMLElement, 'Escape')).toBe(true);
    t.press(t.card, 'c');
    expect(t.options.compose).toHaveBeenCalledOnce();
    t.press(t.card, '/');
    expect(t.options.search).toHaveBeenCalledOnce();
  });
});
