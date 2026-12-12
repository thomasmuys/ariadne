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
