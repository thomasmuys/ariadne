import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MutedSites } from './muted-sites.ts';
import { describe, expect, it } from 'vitest';
import { BOUNDS, setUp } from './test-fixtures/window-tabs-setup.ts';

/** A window showing its browser with a tab on each site. */
function withTabs(...sites: string[]) {
  const t = setUp();
  t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
  for (const text of sites) t.tabs.act({ type: 'open', text });
  const labels = (id: string) => {
    t.tabs.act({ type: 'tab-menu', id });
    return t.menus.at(-1)!.template.map((each) => each.label);
  };
  const click = (id: string, label: string) => {
    t.tabs.act({ type: 'tab-menu', id });
    const item = t.menus.at(-1)!.template.find((each) => each.label === label);
    (item!.click as () => void)();
  };
  return { ...t, ids: t.state().tabs.map((tab) => tab.id), labels, click };
}

describe('Tab sound', () => {
  it('says which tab plays sound, as its page reports it', () => {
    const t = withTabs('a.example', 'music.example');
    const contents = t.views[1]!.webContents;
    contents.emit('audio-state-changed', { audible: true });
    expect(t.state().tabs.map((tab) => tab.audible)).toEqual([false, true]);
    contents.emit('audio-state-changed', { audible: false });
    expect(t.state().tabs.map((tab) => tab.audible)).toEqual([false, false]);
  });

  it('mutes and unmutes a tab from its menu and from the window', () => {
    const t = withTabs('a.example', 'music.example');
    const music = t.ids[1]!;
    const contents = t.views[1]!.webContents;
    expect(t.labels(music)).toEqual([
      'Pin tab',
      'Mute tab',
      'Mute site',
      undefined,
      'Close tab',
    ]);
    t.click(music, 'Mute tab');
    expect(contents.audioMuted).toBe(true);
    expect(t.state().tabs[1]).toMatchObject({ muted: true });
    expect(t.labels(music)).toContain('Unmute tab');

    t.tabs.act({ type: 'unmute', id: music });
    expect(contents.audioMuted).toBe(false);
    expect(t.state().tabs[1]).toMatchObject({ muted: false });
    // Another tab keeps its sound.
    expect(t.views[0]!.webContents.audioMuted).toBe(false);
  });

  it('mutes a tab before its page opens, and the page starts muted', () => {
    const t = setUp();
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    t.tabs.act({ type: 'open' });
    const id = t.state().tabs[0]!.id;
    t.tabs.act({ type: 'mute', id });
    expect(t.views).toHaveLength(0);
    t.tabs.act({ type: 'navigate', id, text: 'music.example' });
    expect(t.views[0]!.webContents.audioMuted).toBe(true);
  });
});

describe('Site sound', () => {
  it('mutes the exact host across windows, profiles and future tabs, then restores sound', () => {
    const sites = new MutedSites();
    const a = setUp(undefined, undefined, sites);
    const b = setUp(undefined, undefined, sites);
    a.tabs.act({ type: 'open', text: 'https://Music.example/radio' });
    b.tabs.act({
      type: 'open',
      text: 'http://music.example:8000/',
      profile: 'p-work',
    });
    b.tabs.act({ type: 'open', text: 'live.music.example' });
    const id = a.state().activeId!;
    a.tabs.act({ type: 'mute-site', id, site: 'music.example' });
    b.tabs.act({ type: 'open', text: 'music.example/next' });
    expect(a.views[0]!.webContents.audioMuted).toBe(true);
    expect(b.views.map((v) => v.webContents.audioMuted)).toEqual([
      true,
      false,
      true,
    ]);
    expect(b.state().tabs.map((t) => t.muted)).toEqual([true, false, true]);
    a.tabs.act({ type: 'unmute-site', id, site: 'music.example' });
    expect(a.views[0]!.webContents.audioMuted).toBe(false);
    expect(b.views.every((v) => !v.webContents.audioMuted)).toBe(true);
    a.tabs.dispose();
    b.tabs.dispose();
  });

  it('applies the menu choice on navigation and keeps a separate tab mute', () => {
    const t = withTabs('music.example', 'music.example/one', 'news.example');
    const [first, second, third] = t.ids;
    t.click(first!, 'Mute tab');
    t.click(second!, 'Mute site');
    expect(t.labels(first!)).toContain('Unmute site');
    t.click(second!, 'Unmute tab');
    expect(t.state().tabs[1]).toMatchObject({ siteMuted: true, muted: false });
    const page = t.views[1]!.webContents;
    page.url = 'https://music.example/two';
    page.emit('did-navigate');
    expect(page.audioMuted).toBe(false);
    page.url = 'https://news.example/';
    page.emit('did-navigate');
    expect(t.labels(second!)).toContain('Mute site');
    page.url = 'https://music.example/three';
    page.emit('did-navigate');
    expect(page.audioMuted).toBe(true);
    t.tabs.act({ type: 'navigate', id: third!, text: 'music.example' });
    expect(t.views[2]!.webContents.audioMuted).toBe(true);
    t.tabs.act({ type: 'navigate', id: third!, text: 'news.example' });
    expect(t.views[2]!.webContents.audioMuted).toBe(false);
    t.click(second!, 'Unmute site');
    expect(t.state().tabs.map((tab) => tab.muted)).toEqual([
      true,
      false,
      false,
    ]);
    t.tabs.dispose();
  });

  it('ignores a stale command and offers no site on a new tab', () => {
    const t = withTabs('other.example');
    t.tabs.act({ type: 'mute-site', id: t.ids[0]!, site: 'music.example' });
    t.tabs.act({ type: 'open', text: 'music.example' });
    expect(t.state().tabs.every((tab) => !tab.muted)).toBe(true);
    t.tabs.act({ type: 'open' });
    expect(t.labels(t.state().activeId!)).not.toContain('Mute site');
    t.tabs.dispose();
  });

  it('reads muted hosts on restart for pinned and sleeping tabs and saves unmuting', ({
    onTestFinished,
  }) => {
    const dir = mkdtempSync(join(tmpdir(), 'site-sound-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'muted.json');
    writeFileSync(file, JSON.stringify(['bad/path', 42]));
    const before = new MutedSites(file);
    expect(before.has('bad/path')).toBe(false);
    before.set('music.example', true);
    const restored = setUp(
      undefined,
      {
        onStart: () => 'continue',
        load: () => ({
          tabs: [true, false].map((pinned) => ({
            profile: 'personal',
            pinned,
            history: { entries: [{ url: 'https://music.example/' }], index: 0 },
          })),
          active: 0,
        }),
        known: () => true,
        save: () => undefined,
      },
      new MutedSites(file),
    );
    const { tabs } = restored.tabs.state();
    expect(tabs).toMatchObject([
      { muted: true, pinned: true },
      { muted: true, asleep: true },
    ]);
    expect(restored.views[0]!.webContents.audioMuted).toBe(true);
    restored.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    restored.tabs.act({ type: 'select', id: tabs[1]!.id });
    expect(restored.views[1]!.webContents.audioMuted).toBe(true);
    restored.tabs.act({
      type: 'unmute-site',
      id: tabs[1]!.id,
      site: 'music.example',
    });
    restored.tabs.dispose();
    expect(new MutedSites(file).has('music.example')).toBe(false);
  });
});

describe('Selected tabs', () => {
  it('mutes a mixed selection, unmutes all, and leaves other tabs alone', () => {
    const t = withTabs(
      'one.example',
      'two.example',
      'three.example',
      'four.example',
    );
    const [a, b, c, d] = t.ids;
    t.tabs.act({ type: 'mute', id: a! });
    t.tabs.act({ type: 'toggle-tab', id: a! });
    expect(t.state().activeId).toBe(d);
    expect(t.labels(b!)).toContain('Mute tab');
    t.click(a!, 'Mute tabs');
    expect(t.views.map((v) => v.webContents.audioMuted)).toEqual([
      true,
      false,
      false,
      true,
    ]);
    t.click(d!, 'Unmute tabs');
    expect(t.state().tabs.every((tab) => !tab.muted)).toBe(true);
    t.tabs.act({ type: 'select-range', id: b! });
    t.tabs.act({ type: 'toggle-tab', id: c! });
    t.click(b!, 'Mute tabs');
    expect(t.state().tabs.map((tab) => tab.muted)).toEqual([
      false,
      true,
      false,
      true,
    ]);
    t.tabs.act({ type: 'select', id: d! });
    expect(t.labels(d!)).toContain('Unmute tab');
    t.tabs.dispose();
  });
});

describe('Showing a tab from search', () => {
  it('selects it and gives its page the keyboard, unlike a click in the row', () => {
    const t = withTabs('a.example', 'b.example');
    const [a, b] = t.ids;
    const page = t.views[0]!.webContents;
    page.calls.length = 0;
    t.tabs.act({ type: 'select', id: a! });
    expect(page.calls).not.toContain('focus');
    t.tabs.act({ type: 'select', id: b! });
    t.tabs.act({ type: 'show', id: a! });
    expect(t.state().activeId).toBe(a);
    expect(page.calls).toContain('focus');
  });
});
