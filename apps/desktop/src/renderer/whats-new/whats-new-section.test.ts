// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdateState } from '../../update-state.ts';
import type { BuildEntry } from './changelog.ts';
import {
  createWhatsNew,
  GROUPING_KEY,
  newSince,
  SEEN_KEY,
  topEntry,
} from './whats-new-section.ts';

const entry = (build: number, upkeep = 0): BuildEntry => ({
  build,
  date: '2026-12-10',
  through: build * 10,
  changes: [{ pr: build * 10, text: `Change in ${build}.` }],
  upkeep,
});
const changelog = { builds: [entry(8, 2), entry(7), entry(6)] };
const tick = () => new Promise((resolve) => setTimeout(resolve));

function setup(current: string | undefined) {
  document.body.innerHTML = '<div id="root"></div>';
  const root = document.querySelector<HTMLElement>('#root')!;
  const state: UpdateState | undefined = current
    ? { current, status: 'idle', checked: false }
    : undefined;
  const api = { getUpdateState: vi.fn(async () => state) };
  const attention = vi.fn<(reason: string | undefined) => void>();
  const part = createWhatsNew(root, api, attention, changelog);
  return { root, attention, part };
}

const badges = (root: HTMLElement) =>
  [...root.querySelectorAll('.nav-badge')].map(
    (badge) => badge.closest('h3')?.firstChild?.textContent,
  );

describe("What's new", () => {
  beforeEach(() => localStorage.clear());

  it('lists every build with its changes and upkeep', async () => {
    const { root } = setup(undefined);
    await tick();
    const headings = [...root.querySelectorAll('h3')].map(
      (h) => h.firstChild?.textContent,
    );
    expect(headings).toEqual(['Build 8', 'Build 7', 'Build 6']);
    expect(root.querySelector('.whats-new-upkeep')?.textContent).toBe(
      'Plus 2 behind-the-scenes improvements.',
    );
  });

  it('marks nothing on a first start and remembers the build', async () => {
    const { root, attention } = setup('0.1.7');
    await tick();
    expect(badges(root)).toEqual([]);
    expect(attention).not.toHaveBeenCalled();
    expect(localStorage.getItem(SEEN_KEY)).toBe('7');
  });

  it('marks the builds since the one you had after an update', async () => {
    localStorage.setItem(SEEN_KEY, '6');
    const { root, attention, part } = setup('0.1.8');
    await tick();
    expect(badges(root)).toEqual(['Build 8', 'Build 7']);
    expect(root.querySelector('.whats-new-summary')?.textContent).toBe(
      'New since build 6, the one you had before: 2 builds.',
    );
    expect(attention).toHaveBeenLastCalledWith(
      "Ariadne updated to build 8. See what's new.",
    );

    part.show();
    expect(attention).toHaveBeenLastCalledWith(undefined);
    expect(localStorage.getItem(SEEN_KEY)).toBe('8');
    // The chips stay while the section shows.
    expect(badges(root)).toEqual(['Build 8', 'Build 7']);
  });

  it('marks nothing when the section already shows as the answer comes', async () => {
    localStorage.setItem(SEEN_KEY, '6');
    const { root, attention, part } = setup('0.1.8');
    part.show();
    await tick();
    expect(attention).toHaveBeenLastCalledWith(undefined);
    expect(attention).not.toHaveBeenCalledWith(
      expect.stringContaining('updated'),
    );
    expect(localStorage.getItem(SEEN_KEY)).toBe('8');
    expect(badges(root)).toEqual(['Build 8', 'Build 7']);
  });

  it('marks nothing after going back to an older build', async () => {
    localStorage.setItem(SEEN_KEY, '8');
    const { attention } = setup('0.1.7');
    await tick();
    expect(attention).not.toHaveBeenCalled();
    expect(localStorage.getItem(SEEN_KEY)).toBe('7');
  });

  it('does nothing in a dev run without a build number', async () => {
    localStorage.setItem(SEEN_KEY, '6');
    const { attention, part } = setup('0.0.0');
    await tick();
    part.show();
    expect(attention).not.toHaveBeenCalled();
    expect(localStorage.getItem(SEEN_KEY)).toBe('6');
  });

  it('says one build in the singular', () => {
    expect(newSince(changelog, 7, 8).summary).toBe(
      'New since build 7, the one you had before: 1 build.',
    );
    expect(newSince(changelog, 8, 8).summary).toBeUndefined();
  });

  it('groups each build’s changes under New, Improved and Fixed', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    const root = document.querySelector<HTMLElement>('#root')!;
    const api = { getUpdateState: vi.fn(async () => undefined) };
    createWhatsNew(root, api, vi.fn(), {
      builds: [
        {
          ...entry(9),
          changes: [
            { pr: 1, text: 'Works again.', kind: 'fixed' },
            { pr: 2, text: 'A calendar.', kind: 'new' },
          ],
        },
      ],
    });
    await tick();
    const kinds = [...root.querySelectorAll('h4')].map((h) => h.textContent);
    expect(kinds).toEqual(['New', 'Fixed']);
    expect(root.querySelector('h4 + ul')?.textContent).toBe('A calendar.');
  });

  it('switches to one list per day, remembers it and keeps New marks', async () => {
    localStorage.setItem(SEEN_KEY, '6');
    const { root } = setup('0.1.8');
    await tick();
    const byDay = [...root.querySelectorAll('button')].find(
      (b) => b.textContent === 'By day',
    )!;
    byDay.click();
    expect(byDay.getAttribute('aria-pressed')).toBe('true');
    expect(localStorage.getItem(GROUPING_KEY)).toBe('day');
    const days = root.querySelectorAll('.whats-new-entry');
    expect(days).toHaveLength(1);
    expect(days[0]?.textContent).toContain('Builds 6 to 8');
    expect(days[0]?.querySelectorAll('li')).toHaveLength(3);
    expect(days[0]?.querySelector('.nav-badge')).not.toBeNull();
    expect(root.querySelector('.whats-new-upkeep')?.textContent).toBe(
      'Plus 2 behind-the-scenes improvements.',
    );

    // Another window switching back is followed.
    localStorage.setItem(GROUPING_KEY, 'build');
    window.dispatchEvent(new StorageEvent('storage', { key: GROUPING_KEY }));
    expect(root.querySelectorAll('.whats-new-entry')).toHaveLength(3);
    localStorage.setItem(GROUPING_KEY, 'day');

    // A new window opens on the grouping used last.
    const again = setup(undefined);
    await tick();
    expect(again.root.querySelectorAll('.whats-new-entry')).toHaveLength(1);
  });

  it('jumps to a build, or its day in By day, from the timeline', async () => {
    const { root } = setup(undefined);
    await tick();
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(
        (this as HTMLElement).dataset.build ??
          (this as HTMLElement).dataset.day ??
          '',
      );
    };
    const row = (name: string) =>
      [
        ...root.querySelectorAll<HTMLButtonElement>('.timeline-rail button'),
      ].find((b) => b.getAttribute('aria-label')?.startsWith(name))!;
    row('Build 7').dispatchEvent(new MouseEvent('click', { detail: 0 }));
    expect(scrolled).toEqual(['7']);
    expect(document.activeElement?.textContent).toContain('Build 7');
    [...root.querySelectorAll('button')]
      .find((b) => b.textContent === 'By day')!
      .click();
    row('Build 7').click();
    expect(scrolled).toEqual(['7', '2026-12-10']);
  });

  it('keeps focus on the entry when another window switches the grouping', async () => {
    localStorage.setItem(GROUPING_KEY, 'build');
    const { root } = setup(undefined);
    await tick();
    Element.prototype.scrollIntoView = () => undefined;
    const row = [
      ...root.querySelectorAll<HTMLButtonElement>('.timeline-rail button'),
    ].find((b) => b.getAttribute('aria-label')?.startsWith('Build 7'))!;
    row.dispatchEvent(new MouseEvent('click', { detail: 0 }));
    expect(document.activeElement?.textContent).toContain('Build 7');

    localStorage.setItem(GROUPING_KEY, 'day');
    window.dispatchEvent(new StorageEvent('storage', { key: GROUPING_KEY }));
    const day = root.querySelector<HTMLElement>('[data-day="2026-12-10"]')!;
    expect(day.querySelector('.whats-new-build')).toBe(document.activeElement);
  });
});

describe('topEntry', () => {
  it('is the first entry in list order that is shown', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((id) =>
      Object.assign(document.createElement('section'), { id }),
    );
    expect(topEntry([a!, b!, c!], new Set([c!, b!]))).toBe(b);
    expect(topEntry([a!, b!, c!], new Set())).toBeUndefined();
  });
});
