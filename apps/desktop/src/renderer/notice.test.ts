// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACTION_NOTICE_MS, createNotice } from './notice.ts';

function setup() {
  document.body.innerHTML = '<p id="notice" hidden></p>';
  const element = document.querySelector<HTMLElement>('#notice')!;
  return { element, ...createNotice(element) };
}

afterEach(() => vi.useRealTimers());

describe('notice', () => {
  it('offers a button that acts once and takes the notice with it', () => {
    const { element, showNotice } = setup();
    const run = vi.fn();
    showNotice('Moved T-3 to the trash.', {
      label: 'Undo',
      name: 'Undo: Moved T-3 to the trash.',
      run,
    });
    expect(element.hidden).toBe(false);
    expect(element.textContent).toBe('Moved T-3 to the trash. Undo');
    const button = element.querySelector('button')!;
    expect(button.getAttribute('aria-label')).toBe(
      'Undo: Moved T-3 to the trash.',
    );
    button.click();
    button.click();
    expect(run).toHaveBeenCalledTimes(1);
    expect(element.hidden).toBe(true);
  });

  it('stays while its button has focus, and goes once focus leaves', () => {
    vi.useFakeTimers();
    const { element, showNotice } = setup();
    showNotice('Moved T-3 to the trash.', { label: 'Undo', run: () => {} });
    element.querySelector('button')!.focus();
    vi.advanceTimersByTime(ACTION_NOTICE_MS);
    expect(element.hidden).toBe(false);
    element.querySelector('button')!.blur();
    element.dispatchEvent(new FocusEvent('focusout'));
    expect(element.hidden).toBe(true);
  });

  it('replaces a notice with the next one, button and all', () => {
    const { element, showNotice } = setup();
    showNotice('Moved T-3 to the trash.', { label: 'Undo', run: () => {} });
    showNotice('Saved.');
    expect(element.textContent).toBe('Saved.');
    expect(element.querySelector('button')).toBeNull();
  });
});
