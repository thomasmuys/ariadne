import { describe, expect, it } from 'vitest';
import { AGENT_PROFILE_ID, DEFAULT_PROFILE } from './profiles.ts';
import { MAX_TABS, TabList } from './tab-list.ts';

const ids = (list: TabList) => list.state().tabs.map((tab) => tab.id);

describe('TabList', () => {
  it('opens a tab after the active one and shows it', () => {
    const list = new TabList();
    const a = list.open()!;
    const b = list.open()!;
    list.select(a.id);
    const c = list.open()!;
    expect(ids(list)).toEqual([a.id, c.id, b.id]);
    expect(list.activeId).toBe(c.id);
  });

  it('opens a tab at a given place', () => {
    const list = new TabList();
    const [a, b] = [list.open()!, list.open()!];
    const first = list.open({ at: 0 })!;
    const last = list.open({ at: 99 })!;
    expect(ids(list)).toEqual([first.id, a.id, b.id, last.id]);
    expect(list.indexOf(b.id)).toBe(2);
    expect(list.indexOf('none')).toBe(-1);
  });

  it('switches tabs by key: round the row, by place and the last', () => {
    const list = new TabList();
    expect(list.switchTo('next-tab')).toBe(false);
    const [a, b, c] = [list.open()!, list.open()!, list.open()!];
    expect(list.switchTo('next-tab')).toBe(true);
    expect(list.activeId).toBe(a.id);
    expect(list.switchTo('previous-tab')).toBe(true);
    expect(list.activeId).toBe(c.id);
    list.switchTo('previous-tab');
    expect(list.activeId).toBe(b.id);
    list.switchTo('tab-1');
    expect(list.activeId).toBe(a.id);
    list.switchTo('last-tab');
    expect(list.activeId).toBe(c.id);
    expect(list.switchTo('tab-4')).toBe(false);
    expect(list.activeId).toBe(c.id);
  });

  it('keeps the active tab when one opens in the background', () => {
    const list = new TabList();
    const a = list.open()!;
    list.open({ url: 'https://a.example/', background: true });
    expect(list.activeId).toBe(a.id);
  });

  it('shows the tab to the right after closing the active one, else the left', () => {
    const list = new TabList();
    const [a, b, c] = [list.open()!, list.open()!, list.open()!];
    list.select(b.id);
    list.close(b.id);
    expect(list.activeId).toBe(c.id);
    list.close(c.id);
    expect(list.activeId).toBe(a.id);
    list.close(a.id);
    expect(list.activeId).toBeUndefined();
  });

  it('keeps the active tab when another closes', () => {
    const list = new TabList();
    const a = list.open()!;
    const b = list.open()!;
    list.close(a.id);
    expect(list.activeId).toBe(b.id);
  });

  it('counts only real changes in its version', () => {
    const list = new TabList();
    const a = list.open()!;
    const version = list.state().version;
    expect(list.update(a.id, { title: '' })).toBe(false);
    expect(list.select(a.id)).toBe(true);
    expect(list.state().version).toBe(version);
    expect(list.update(a.id, { title: 'Docs' })).toBe(true);
    expect(list.state().version).toBe(version + 1);
    expect(list.close('missing')).toBe(false);
  });

  it("opens new tabs in the active tab's profile, never in agents' own", () => {
    const list = new TabList();
    expect(list.open()!.profile).toBe(DEFAULT_PROFILE.id);
    list.open({ profile: 'p-studio' });
    expect(list.open()!.profile).toBe('p-studio');
    list.open({ profile: AGENT_PROFILE_ID });
    expect(list.open()!.profile).toBe(DEFAULT_PROFILE.id);
    // A background tab is not the active one: its profile does not count.
    list.open({ profile: 'p-studio', background: true });
    expect(list.open()!.profile).toBe(DEFAULT_PROFILE.id);
  });

  it(`refuses more than ${MAX_TABS} tabs`, () => {
    const list = new TabList();
    for (let i = 0; i < MAX_TABS; i++) list.open();
    expect(list.open()).toBeUndefined();
    expect(list.size).toBe(MAX_TABS);
  });
});
