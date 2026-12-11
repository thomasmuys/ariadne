// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  DefaultBrowserState,
  MakeDefaultResult,
} from '../../browser-tabs/default-browser-channels.ts';
import { mountDefaultBrowserSetting } from './default-browser-setting.ts';

afterEach(() => {
  document.body.replaceChildren();
});

function setUp(
  states: DefaultBrowserState[],
  make: () => Promise<MakeDefaultResult> = () =>
    Promise.resolve('settings-opened'),
) {
  const root = document.createElement('div');
  document.body.append(root);
  const answers = [...states];
  const getDefaultBrowser = vi.fn(() =>
    Promise.resolve(answers.length > 1 ? answers.shift()! : answers[0]!),
  );
  const part = mountDefaultBrowserSetting(root, {
    getDefaultBrowser,
    makeDefaultBrowser: vi.fn(make),
  });
  const section = root.querySelector<HTMLElement>('.settings-default-browser')!;
  const button = [...root.querySelectorAll('button')].find(
    (b) => b.textContent === 'Make default',
  )!;
  const status = root.querySelector('.settings-status')!;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { root, part, section, button, status, settle, getDefaultBrowser };
}

describe('Settings › Browser default browser', () => {
  it('offers Make default while another browser is the default', async () => {
    const t = setUp(['other']);
    t.part.show?.();
    await t.settle();
    expect(t.section.hidden).toBe(false);
    expect(t.status.textContent).toContain('Another browser is your default');
    expect(t.button.parentElement!.hidden).toBe(false);
    t.button.click();
    await t.settle();
    expect(t.root.textContent).toContain('choose Set default');
  });

  it('says so once Ariadne is the default, checking again when the window comes back', async () => {
    const t = setUp(['other', 'default']);
    t.part.show?.();
    await t.settle();
    window.dispatchEvent(new Event('focus'));
    await t.settle();
    expect(t.getDefaultBrowser).toHaveBeenCalledTimes(2);
    expect(t.status.textContent).toContain('Ariadne is your default browser');
    expect(t.button.parentElement!.hidden).toBe(true);
  });

  it('explains an install Windows doesn’t know, and hides itself on Linux', async () => {
    const unregistered = setUp(['unregistered']);
    unregistered.part.show?.();
    await unregistered.settle();
    expect(unregistered.status.textContent).toContain('installer');
    expect(unregistered.button.parentElement!.hidden).toBe(true);

    const linux = setUp(['unsupported']);
    linux.part.show?.();
    await linux.settle();
    expect(linux.section.hidden).toBe(true);
  });

  it('shows why Make default failed', async () => {
    const t = setUp(['other'], () => Promise.reject(new Error('No settings')));
    t.part.show?.();
    await t.settle();
    t.button.click();
    await t.settle();
    const alert = t.root.querySelector<HTMLElement>('[role="alert"]')!;
    expect(alert.hidden).toBe(false);
    expect(alert.textContent).toContain('No settings');
  });
});
