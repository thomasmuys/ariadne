import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SLEEP_CHECK_MS } from './tab-sleep.ts';
import { BOUNDS, setUp } from './test-fixtures/window-tabs-setup.ts';

const MINUTE = 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** A window showing its browser with tabs open on `sites`, the last one shown. */
function withTabs(...sites: string[]) {
  const t = setUp();
  t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
  for (const text of sites) t.tabs.act({ type: 'open', text });
  /** Lets `minutes` go by, with the checks that run meanwhile. */
  const pass = (minutes: number) => {
    for (let i = 0; i < (minutes * MINUTE) / SLEEP_CHECK_MS; i++) {
      t.tick(SLEEP_CHECK_MS);
      vi.advanceTimersByTime(SLEEP_CHECK_MS);
    }
  };
  const asleep = () =>
    t
      .state()
      .tabs.filter((tab) => tab.asleep)
      .map((tab) => tab.url);
  return { ...t, ids: t.state().tabs.map((tab) => tab.id), pass, asleep };
}

describe('Sleeping tabs', () => {
  it('frees a page left for 30 minutes and loads it again when shown', () => {
    const t = withTabs('a.example', 'b.example');
    const [a, b] = t.ids;
    const page = t.views[1]!;
    page.webContents.entries = {
      list: [
        { url: 'https://b.example/', title: 'B' },
        { url: 'https://b.example/next', title: 'Next', pageState: 's' },
      ],
      index: 1,
    };
    t.tabs.act({ type: 'select', id: a! });
    t.pass(29);
    expect(t.asleep()).toEqual([]);
    t.pass(2);
    expect(t.asleep()).toEqual(['https://b.example/']);
    expect(page.webContents.calls).toContain('close');
    expect(t.children.has(page)).toBe(false);
    expect(t.state().tabs[1]).toMatchObject({ pageId: undefined });
    // The tab shown all along stays awake.
    expect(t.views[0]!.webContents.calls).not.toContain('close');

    t.tabs.act({ type: 'select', id: b! });
    const woken = t.views[2]!;
    expect(woken.webContents.restored).toEqual([
      { entries: page.webContents.entries.list, index: 1 },
    ]);
    expect(woken.visible).toBe(true);
    expect(t.state().tabs[1]).toMatchObject({
      asleep: false,
      audible: false,
      muted: false,
      pageId: woken.webContents.id,
    });
  });

  it('keeps pinned, agents’, sounding and calling tabs awake', () => {
    const t = withTabs(
      'pin.example',
      'music.example',
      'call.example',
      'x.example',
    );
    const [pinned, , call, shown] = t.ids;
    t.tabs.act({ type: 'tab-menu', id: pinned! });
    const pin = t.menus.at(-1)!.template.find((i) => i.label === 'Pin tab');
    (pin!.click as () => void)();
    // Its wait for the page is left running: only the tab matters here.
    void t.tabs.openForAgent('https://agent.example/', 0).catch(() => {});
    t.views[1]!.webContents.audible = true;
    t.tabs.inCall(call!);
    t.tabs.act({ type: 'open', text: 'last.example' });
    t.tabs.act({ type: 'select', id: shown! });
    t.pass(31);
    expect(t.asleep()).toEqual(['https://last.example/']);

    // Once the sound stops, or the call's page is left, they count as unused.
    t.views[1]!.webContents.audible = false;
    t.views[2]!.webContents.emit('did-navigate');
    t.pass(31);
    expect(t.asleep()).toEqual([
      'https://music.example/',
      'https://call.example/',
      'https://last.example/',
    ]);
  });

  it('keeps a tab with DevTools open, a question or an error page awake', () => {
    const t = withTabs(
      'tools.example',
      'ask.example',
      'broken.example',
      'x.example',
    );
    const [, ask, broken] = t.ids;
    t.views[0]!.webContents.devToolsOpen = true;
    t.tabs.askPermission(ask!, {
      origin: 'https://ask.example',
      check: () => ['camera'],
      remember: vi.fn(),
      done: vi.fn(),
    });
    t.views[2]!.webContents.emit('did-fail-load', {}, -105, 'ERR', '', true);
    expect(t.state().tabs.find((tab) => tab.id === broken)?.error).toBe('ERR');
    t.pass(31);
    expect(t.asleep()).toEqual([]);
  });

  it('keeps the active tab awake while the browser is hidden', () => {
    const t = withTabs('a.example', 'b.example');
    t.tabs.act({ type: 'layout', shown: false });
    t.pass(31);
    expect(t.asleep()).toEqual(['https://a.example/']);
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    expect(t.views[1]!.visible).toBe(true);
  });

  it('counts a tab unpinned or answered as unused from then', () => {
    const t = withTabs('a.example', 'b.example', 'c.example');
    const [a, b] = t.ids;
    t.tabs.act({ type: 'tab-menu', id: a! });
    const pin = t.menus.at(-1)!.template.find((i) => i.label === 'Pin tab');
    (pin!.click as () => void)();
    t.tabs.askPermission(b!, {
      origin: 'https://b.example',
      check: () => ['camera'],
      remember: vi.fn(),
      done: vi.fn(),
    });
    t.pass(60);
    t.tabs.act({ type: 'tab-menu', id: a! });
    const unpin = t.menus.at(-1)!.template.find((i) => i.label === 'Unpin tab');
    (unpin!.click as () => void)();
    t.tabs.act({
      type: 'permission',
      id: b!,
      prompt: t.state().tabs.find((tab) => tab.id === b)!.permission!.id,
      answer: 'block',
    });
    t.pass(29);
    expect(t.asleep()).toEqual([]);
    t.pass(2);
    expect(t.asleep()).toEqual(['https://a.example/', 'https://b.example/']);
  });

  it('gives a sleeping tab’s page the keys when Ctrl+Tab shows it', () => {
    const t = withTabs('a.example', 'b.example');
    t.tabs.act({ type: 'select', id: t.ids[0]! });
    t.pass(31);
    t.key(t.windowContents, 'Tab', { control: true });
    expect(t.views[2]!.webContents.calls).toContain('focus');
    expect(t.focusAddress).not.toHaveBeenCalled();
  });

  it('reopens a sleeping tab closed by the user with its history', () => {
    const t = withTabs('a.example', 'b.example');
    const [a, b] = t.ids;
    t.views[1]!.webContents.entries = {
      list: [{ url: 'https://b.example/', title: 'B' }],
      index: 0,
    };
    t.tabs.act({ type: 'select', id: a! });
    t.pass(31);
    t.tabs.act({ type: 'close', id: b! });
    t.key(t.windowContents, 'T', { ...t.command, shift: true });
    expect(t.views[2]!.webContents.restored).toEqual([
      { entries: [{ url: 'https://b.example/', title: 'B' }], index: 0 },
    ]);
  });

  it('tells an agent reading a sleeping tab to show it first', async () => {
    const t = withTabs('a.example', 'b.example');
    t.tabs.act({ type: 'select', id: t.ids[0]! });
    t.pass(31);
    await expect(t.tabs.clip(t.ids[1]!, 'article')).rejects.toThrow(
      'This tab is asleep',
    );
  });

  it('stops checking once the window closes', () => {
    const t = withTabs('a.example', 'b.example');
    t.tabs.act({ type: 'select', id: t.ids[0]! });
    t.tabs.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps a muted tab muted when its page wakes', () => {
    const t = withTabs('a.example', 'music.example');
    const [a, music] = t.ids;
    t.tabs.act({ type: 'mute', id: music! });
    expect(t.views[1]!.webContents.audioMuted).toBe(true);
    t.tabs.act({ type: 'select', id: a! });
    t.pass(31);
    expect(t.asleep()).toEqual(['https://music.example/']);
    t.tabs.act({ type: 'select', id: music! });
    expect(t.views[2]!.webContents.audioMuted).toBe(true);
    expect(t.state().tabs[1]).toMatchObject({ muted: true, asleep: false });
  });
});
