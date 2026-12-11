// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createNoticeSetting } from './notice-setting.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve));

function setup(stored: boolean, set = () => Promise.resolve()) {
  document.body.innerHTML = '<div id="notifications"></div>';
  let fromMain: (enabled: boolean) => void = () => undefined;
  const api = {
    getRunNotices: vi.fn(() => Promise.resolve(stored)),
    setRunNotices: vi.fn(set),
    onRunNotices: (listener: (enabled: boolean) => void) => {
      fromMain = listener;
      return () => undefined;
    },
  };
  createNoticeSetting(document.querySelector('#notifications')!, api);
  const box = document.querySelector<HTMLInputElement>('#run-notices')!;
  return { api, box, fromMain: (enabled: boolean) => fromMain(enabled) };
}

describe('notification setting', () => {
  it('shows the stored choice and is labelled', async () => {
    const { box } = setup(false);
    await settle();
    expect(box.checked).toBe(false);
    expect(box.closest('label')?.textContent).toBe(
      'Notify me when an agent run needs me or finishes, for task reminders and before meetings',
    );
  });

  it('turns notifications off and follows other windows', async () => {
    const { api, box, fromMain } = setup(true);
    await settle();
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    expect(api.setRunNotices).toHaveBeenCalledWith(false);
    fromMain(true);
    expect(box.checked).toBe(true);
  });

  it('shows what is in force when saving fails', async () => {
    const { api, box } = setup(true, () => Promise.reject(new Error('no')));
    await settle();
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    await settle();
    expect(api.getRunNotices).toHaveBeenCalledTimes(2);
    expect(box.checked).toBe(true);
  });
});
