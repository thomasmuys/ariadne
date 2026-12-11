// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { onFindKey } from './find-key.ts';

const press = (init: KeyboardEventInit) => {
  const event = new KeyboardEvent('keydown', { cancelable: true, ...init });
  document.dispatchEvent(event);
  return event.defaultPrevented;
};

describe('the find key in Agent runs', () => {
  it('finds on Ctrl+F only while the view shows and no dialog is open', () => {
    let shows = false;
    const find = vi.fn();
    onFindKey(() => shows, find);
    expect(press({ key: 'f', ctrlKey: true })).toBe(false);
    shows = true;
    expect(press({ key: 'f', ctrlKey: true })).toBe(true);
    expect(press({ key: 'f', ctrlKey: true, shiftKey: true })).toBe(false);
    expect(press({ key: 'g', ctrlKey: true })).toBe(false);
    const dialog = document.createElement('div');
    dialog.className = 'dialog-backdrop';
    document.body.append(dialog);
    expect(press({ key: 'f', ctrlKey: true })).toBe(false);
    dialog.remove();
    expect(find).toHaveBeenCalledTimes(1);
  });
});
