// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onCommandKey } from './shell.ts';

const press = (
  init: KeyboardEventInit,
  target: EventTarget = document.body,
) => {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
};

// Each test's listeners go when it ends, so they don't see the next test's keys.
const added: [string, EventListenerOrEventListenerObject][] = [];
const add = document.addEventListener.bind(document);
vi.spyOn(document, 'addEventListener').mockImplementation(
  (type: string, listener: EventListenerOrEventListenerObject) => {
    added.push([type, listener]);
    add(type, listener);
  },
);
afterEach(() => {
  for (const [type, listener] of added.splice(0)) {
    document.removeEventListener(type, listener);
  }
  document.body.innerHTML = '';
});

describe('onCommandKey', () => {
  it('runs on Ctrl and the key, once while it is held', () => {
    const run = vi.fn();
    onCommandKey('j', run);
    expect(press({ key: 'j', ctrlKey: true }).defaultPrevented).toBe(true);
    press({ key: 'j', ctrlKey: true, repeat: true });
    press({ key: 'j', ctrlKey: true, shiftKey: true });
    press({ key: 'j' });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('takes slash with Shift, as layouts that need Shift for it send it', () => {
    const run = vi.fn();
    onCommandKey('/', run);
    press({ key: '/', code: 'Digit7', ctrlKey: true, shiftKey: true });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('leaves a key the editor already used alone', () => {
    const run = vi.fn();
    onCommandKey('/', run);
    document.body.innerHTML = '<div id="editor" tabindex="0"></div>';
    const editor = document.querySelector('#editor')!;
    // On a German layout ProseMirror reads Ctrl+Shift+7: the numbered list.
    editor.addEventListener('keydown', (event) => event.preventDefault());
    press({ key: '/', code: 'Digit7', ctrlKey: true, shiftKey: true }, editor);
    expect(run).not.toHaveBeenCalled();
  });

  it('runs nothing behind a modal dialog but the shortcut sheet key', () => {
    const search = vi.fn();
    const sheet = vi.fn();
    onCommandKey('k', search);
    onCommandKey('/', sheet);
    document.body.innerHTML = '<div class="dialog-backdrop"></div>';
    press({ key: 'k', ctrlKey: true });
    press({ key: '/', ctrlKey: true });
    expect(search).not.toHaveBeenCalled();
    expect(sheet).toHaveBeenCalledTimes(1);
  });
});
