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

  it('moves a tab within its group: pinned ones stay first', () => {
    const list = new TabList();
    const [a, b, c, d] = [
      list.open()!,
      list.open()!,
      list.open()!,
      list.open()!,
    ];
    const version = list.state().version;
    expect(list.move(c.id, 0)).toBe(true);
    expect(ids(list)).toEqual([c.id, a.id, b.id, d.id]);
    expect(list.state().version).toBeGreaterThan(version);
    expect(list.move(c.id, 0)).toBe(false);
    expect(list.move('none', 0)).toBe(false);
    expect(list.pin(d.id, true)).toBe(true);
    expect(list.pin(d.id, true)).toBe(false);
    expect(ids(list)).toEqual([d.id, c.id, a.id, b.id]);
    expect(list.get(d.id)?.pinned).toBe(true);
    expect(list.pin(b.id, true)).toBe(true);
    expect(ids(list)).toEqual([d.id, b.id, c.id, a.id]);
    // A pinned tab never leaves the pinned ones, nor another tab joins them.
    expect(list.move(d.id, 3)).toBe(true);
    expect(ids(list)).toEqual([b.id, d.id, c.id, a.id]);
    expect(list.move(a.id, 0)).toBe(true);
    expect(ids(list)).toEqual([b.id, d.id, a.id, c.id]);
    // Unpinned, it goes first after the pinned tabs.
    expect(list.pin(b.id, false)).toBe(true);
    expect(ids(list)).toEqual([d.id, b.id, a.id, c.id]);
    expect(list.get(b.id)?.pinned).toBe(false);
  });

  it('moves a dropped tab beside another, by id, only within its group', () => {
    const list = new TabList();
    const [a, b, c] = [list.open()!, list.open()!, list.open()!];
    expect(list.moveBeside(a.id, c.id, true)).toBe(true);
    expect(ids(list)).toEqual([b.id, c.id, a.id]);
    expect(list.moveBeside(a.id, b.id, false)).toBe(true);
    expect(ids(list)).toEqual([a.id, b.id, c.id]);
    expect(list.moveBeside(a.id, b.id, false)).toBe(false);
    expect(list.moveBeside(a.id, 'gone', true)).toBe(false);
    list.pin(c.id, true);
    expect(list.moveBeside(a.id, c.id, false)).toBe(false);
    expect(ids(list)).toEqual([c.id, a.id, b.id]);
  });

  it('opens other tabs after the pinned ones, and pinned ones among them', () => {
    const list = new TabList();
    const a = list.open()!;
    const b = list.open()!;
    list.pin(a.id, true);
    list.pin(b.id, true);
    list.select(a.id);
    const c = list.open()!;
    expect(ids(list)).toEqual([a.id, b.id, c.id]);
    const d = list.open({ at: 0 })!;
    expect(ids(list)).toEqual([a.id, b.id, d.id, c.id]);
    const e = list.open({ at: 1, pinned: true })!;
    const f = list.open({ at: 9, pinned: true })!;
    expect(ids(list)).toEqual([a.id, e.id, b.id, f.id, d.id, c.id]);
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
