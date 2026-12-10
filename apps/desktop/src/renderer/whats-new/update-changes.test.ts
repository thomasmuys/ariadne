// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { UpdateState } from '../../update-state.ts';
import type { BuildEntry } from './changelog.ts';
import { createUpdateChanges, offeredBuilds } from './update-changes.ts';

const entry = (build: number): BuildEntry => ({
  build,
  date: '2026-12-10',
  through: build * 10,
  changes: [{ pr: build * 10, text: `Change in ${build}.` }],
  upkeep: 0,
});
const published = { builds: [entry(9), entry(8), entry(7), entry(6)] };
const tick = () => new Promise((resolve) => setTimeout(resolve));

function setup(
  initial: UpdateState | undefined,
  changelog: (version: string) => Promise<unknown>,
) {
  document.body.innerHTML = '<section id="changes"></section>';
  const root = document.querySelector<HTMLElement>('#changes')!;
  let push: (state: UpdateState) => void = () => undefined;
  const api = {
    getUpdateState: vi.fn(async () => initial),
    onUpdateState: vi.fn((listener: (state: UpdateState) => void) => {
      push = listener;
      return () => undefined;
    }),
    getReleaseChangelog: vi.fn(changelog),
  };
  const part = createUpdateChanges(root, api);
  part.show();
  return { root, api, part, push: (state: UpdateState) => push(state) };
}

const headings = (root: HTMLElement) =>
  [...root.querySelectorAll('h4.whats-new-build')].map(
    (h) => h.firstChild?.textContent,
  );

describe('offeredBuilds', () => {
  it('takes the builds after the installed one up to the offered one', () => {
    expect(
      offeredBuilds(published, '0.1.6', '0.1.8')?.map((b) => b.build),
    ).toEqual([8, 7]);
  });

  it('gives nothing for a missing or unreadable changelog', () => {
    expect(offeredBuilds(undefined, '0.1.6', '0.1.8')).toBeUndefined();
    expect(offeredBuilds({ builds: 'x' }, '0.1.6', '0.1.8')).toBeUndefined();
    expect(offeredBuilds(published, '0.1.6', '1.0.0')).toBeUndefined();
  });
});

describe('update changes', () => {
  it('stays hidden while no update is offered', async () => {
    const { root, api } = setup(
      { current: '0.1.6', status: 'idle', checked: true },
      async () => published,
    );
    await tick();
    expect(root.hidden).toBe(true);
    expect(api.getReleaseChangelog).not.toHaveBeenCalled();
  });

  it('lists each build since the installed one, per build', async () => {
    const { root, api } = setup(
      { current: '0.1.6', status: 'available', version: '0.1.8' },
      async () => published,
    );
    await tick();
    expect(api.getReleaseChangelog).toHaveBeenCalledWith('0.1.8');
    expect(root.hidden).toBe(false);
    expect(root.querySelector('h3')?.textContent).toBe('New since build 6');
    expect(headings(root)).toEqual(['Build 8', 'Build 7']);
    expect(root.textContent).toContain('Change in 7.');
  });

  it('does not reload or redraw while the download progresses', async () => {
    const { root, api, push } = setup(
      { current: '0.1.6', status: 'available', version: '0.1.8' },
      async () => published,
    );
    await tick();
    const list = root.querySelector('.whats-new-list');
    push({
      current: '0.1.6',
      status: 'downloading',
      version: '0.1.8',
      percent: 40,
    });
    push({ current: '0.1.6', status: 'ready', version: '0.1.8' });
    await tick();
    expect(api.getReleaseChangelog).toHaveBeenCalledTimes(1);
    expect(root.querySelector('.whats-new-list')).toBe(list);
  });

  it('keeps a newer offer over an older answer', async () => {
    let answerOld: (data: unknown) => void = () => undefined;
    const { root, push } = setup(
      { current: '0.1.6', status: 'available', version: '0.1.7' },
      (version) =>
        version === '0.1.7'
          ? new Promise((resolve) => (answerOld = resolve))
          : Promise.resolve(published),
    );
    await tick();
    push({ current: '0.1.6', status: 'available', version: '0.1.9' });
    await tick();
    answerOld({ builds: [entry(7)] });
    await tick();
    expect(headings(root)).toEqual(['Build 9', 'Build 8', 'Build 7']);
  });

  it('says so when offline, and tries again when Updates shows again', async () => {
    let online = false;
    const { root, api, part, push } = setup(
      { current: '0.1.6', status: 'available', version: '0.1.8' },
      async () => {
        if (!online) throw new Error('offline');
        return published;
      },
    );
    await tick();
    expect(root.textContent).toContain("Can't load what changed right now.");
    // Progress pushes for the same offer don't hammer the network.
    push({
      current: '0.1.6',
      status: 'downloading',
      version: '0.1.8',
      percent: 10,
    });
    expect(api.getReleaseChangelog).toHaveBeenCalledTimes(1);
    online = true;
    part.hide();
    part.show();
    await tick();
    expect(api.getReleaseChangelog).toHaveBeenCalledTimes(2);
    expect(headings(root)).toEqual(['Build 8', 'Build 7']);
  });

  it('waits until Updates shows before asking GitHub', async () => {
    document.body.innerHTML = '<section id="changes"></section>';
    const root = document.querySelector<HTMLElement>('#changes')!;
    const api = {
      getUpdateState: vi.fn(async (): Promise<UpdateState> => ({
        current: '0.1.6',
        status: 'available',
        version: '0.1.8',
      })),
      onUpdateState: vi.fn(() => () => undefined),
      getReleaseChangelog: vi.fn(async () => published),
    };
    const part = createUpdateChanges(root, api);
    await tick();
    expect(api.getReleaseChangelog).not.toHaveBeenCalled();
    expect(root.hidden).toBe(true);
    part.show();
    await tick();
    expect(api.getReleaseChangelog).toHaveBeenCalledWith('0.1.8');
    expect(root.hidden).toBe(false);
    expect(root.getAttribute('aria-labelledby')).toBe('update-changes-title');
  });

  it('says when the release carries no changelog', async () => {
    const { root } = setup(
      { current: '0.1.6', status: 'available', version: '0.1.8' },
      async () => undefined,
    );
    await tick();
    expect(root.textContent).toContain("aren't published with it");
  });
});
