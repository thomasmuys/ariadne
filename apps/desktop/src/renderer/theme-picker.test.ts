// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { ThemeSource } from '../theme.ts';
import { createThemePicker } from './theme-picker.ts';

function setup(initial: Promise<ThemeSource>) {
  document.body.innerHTML = '<div id="theme"></div>';
  const root = document.querySelector<HTMLElement>('#theme')!;
  let push: (theme: ThemeSource) => void = () => undefined;
  const api = {
    getTheme: vi.fn(() => initial),
    onTheme: vi.fn((listener: (theme: ThemeSource) => void) => {
      push = listener;
      return () => undefined;
    }),
    setTheme: vi.fn<(theme: ThemeSource) => Promise<void>>(
      async () => undefined,
    ),
  };
  createThemePicker(root, api);
  const select = root.querySelector('select')!;
  return { root, api, select, push: (theme: ThemeSource) => push(theme) };
}

const tick = () => new Promise((resolve) => setTimeout(resolve));

function choose(select: HTMLSelectElement, value: ThemeSource) {
  select.value = value;
  select.dispatchEvent(new Event('change'));
}

describe('createThemePicker', () => {
  it('offers the three themes under a label and shows the current one', async () => {
    const { root, select } = setup(Promise.resolve('dark'));
    expect(root.querySelector('label')!.htmlFor).toBe(select.id);
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'Follow system',
      'Light',
      'Dark',
    ]);
    await tick();
    expect(select.value).toBe('dark');
  });

  it('saves a choice', async () => {
    const { api, select } = setup(Promise.resolve('system'));
    await tick();
    choose(select, 'light');
    expect(api.setTheme).toHaveBeenCalledWith('light');
  });

  it('does not let a late first answer undo the user’s choice', async () => {
    let answer: (theme: ThemeSource) => void = () => undefined;
    const { select } = setup(new Promise((resolve) => (answer = resolve)));
    choose(select, 'dark');
    answer('system');
    await tick();
    expect(select.value).toBe('dark');
  });

  it('follows a choice made in another window, unless the menu has focus', async () => {
    const { select, push } = setup(Promise.resolve('system'));
    await tick();
    push('dark');
    expect(select.value).toBe('dark');
    select.focus();
    push('light');
    expect(select.value).toBe('dark');
    select.blur();
    expect(select.value).toBe('light');
  });

  it('follows another window while this one is in the background', async () => {
    const { select, push } = setup(Promise.resolve('system'));
    await tick();
    select.focus();
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    push('dark');
    expect(select.value).toBe('dark');
    hasFocus.mockRestore();
  });

  it('shows what is in force when saving fails', async () => {
    const { api, select } = setup(Promise.resolve('system'));
    await tick();
    api.setTheme.mockRejectedValueOnce(new Error('no'));
    choose(select, 'dark');
    await tick();
    await tick();
    expect(api.getTheme).toHaveBeenCalledTimes(2);
    expect(select.value).toBe('system');
  });
});
