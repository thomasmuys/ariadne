// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AdBlockAction,
  AdBlockState,
} from '../../browser-tabs/ad-block.ts';
import { listsNote, mountAdBlockSetting } from './ad-block-setting.ts';

const STATE: AdBlockState = {
  version: 1,
  on: true,
  allowed: ['b.example', 'a.example'],
  listsUpdatedAt: null,
  listsError: null,
};

const flush = () => new Promise((resolve) => setTimeout(resolve));

afterEach(() => document.body.replaceChildren());

function setUp(answer: () => Promise<void> = () => Promise.resolve()) {
  const root = document.createElement('div');
  document.body.append(root);
  let push: (state: AdBlockState) => void = () => undefined;
  const sent: AdBlockAction[] = [];
  const part = mountAdBlockSetting(root, {
    getAdBlock: vi.fn(() => Promise.resolve(STATE)),
    onAdBlock: (listener) => {
      push = listener;
      return () => undefined;
    },
    adBlockAction: (action) => {
      sent.push(action);
      return answer();
    },
  });
  const box = root.querySelector<HTMLInputElement>('#browser-ad-block')!;
  const sites = () =>
    [...root.querySelectorAll('li .settings-site-name')].map(
      (name) => name.textContent,
    );
  return { root, part, box, sent, sites, push: (s: AdBlockState) => push(s) };
}

describe('mountAdBlockSetting', () => {
  it('shows the switch and the sites where ads load', async () => {
    const { part, box, sites } = setUp();
    expect(box.disabled).toBe(true);
    part.show?.();
    await flush();
    expect(box.disabled).toBe(false);
    expect(box.checked).toBe(true);
    expect(sites()).toEqual(['b.example', 'a.example']);
  });

  it('turns blocking off everywhere', async () => {
    const { part, box, sent, push, root } = setUp();
    part.show?.();
    await flush();
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    expect(sent).toEqual([{ type: 'set-on', on: false }]);
    push({ ...STATE, version: 2, on: false });
    await flush();
    expect(box.checked).toBe(false);
    expect(root.querySelector('ul')!.hidden).toBe(true);
  });

  it('blocks a site again and keeps the keyboard in the section', async () => {
    const { part, root, sent, push, sites } = setUp();
    part.show?.();
    await flush();
    const again = root.querySelector<HTMLButtonElement>('li button')!;
    again.focus();
    again.click();
    expect(sent).toEqual([{ type: 'site', site: 'b.example', blocked: true }]);
    expect(document.activeElement?.textContent).toBe('Ads and trackers');
    push({ ...STATE, version: 2, allowed: ['a.example'] });
    expect(sites()).toEqual(['a.example']);
  });

  it('doesn’t redraw the list under a focused button', async () => {
    const { part, root, push, sites } = setUp();
    part.show?.();
    await flush();
    root.querySelector<HTMLButtonElement>('li button')!.focus();
    push({ ...STATE, version: 2, allowed: ['c.example'] });
    expect(sites()).toEqual(['b.example', 'a.example']);
  });

  it('shows a refusal and what main has', async () => {
    const { part, box, root } = setUp(() =>
      Promise.reject(new Error('Disk full')),
    );
    part.show?.();
    await flush();
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    await flush();
    expect(box.checked).toBe(true);
    expect(root.querySelector('[role="alert"]')!.textContent).toContain(
      'Disk full',
    );
  });
});

describe('listsNote', () => {
  const now = new Date(2026, 11, 11, 9);

  it('says how fresh the lists are', () => {
    expect(listsNote(STATE, now)).toBe(
      'The filter lists download the first time you browse.',
    );
    const today = new Date(2026, 11, 11, 7).toISOString();
    expect(listsNote({ ...STATE, listsUpdatedAt: today }, now)).toBe(
      'The filter lists were updated today.',
    );
    const yesterday = new Date(2026, 11, 10, 7).toISOString();
    expect(listsNote({ ...STATE, listsUpdatedAt: yesterday }, now)).toBe(
      'The filter lists were updated yesterday.',
    );
  });

  it('says why the last update failed', () => {
    expect(listsNote({ ...STATE, listsError: 'offline' }, now)).toContain(
      'The last update failed (offline)',
    );
  });

  it('says ads load when blocking is off', () => {
    expect(listsNote({ ...STATE, on: false }, now)).toBe(
      'Ads and trackers load on every site.',
    );
  });
});
