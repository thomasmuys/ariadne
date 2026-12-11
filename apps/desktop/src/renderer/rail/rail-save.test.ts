import type { Project } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { saveFromRail } from './rail-save.ts';
import { latestAnswer } from '../latest-answer.ts';

const project = (name: string, pinned = false): Project => ({
  id: name,
  name,
  icon: '',
  color: null,
  pinned,
  position: 0,
  folders: [],
  ai: null,
  identityId: null,
  cloudRuns: false,
  codexCloudRuns: false,
  archivedAt: null,
  createdAt: '2026-12-10T00:00:00.000Z',
  updatedAt: '2026-12-10T00:00:00.000Z',
});

function setup(host: Project[]) {
  let shown = [project('Loom')];
  const lists = latestAnswer();
  const loads: number[] = [];
  const options = {
    get: () => shown,
    set: (list: Project[]) => (shown = list),
    load: async () => {
      loads.push(lists.ask().order);
      shown = host;
    },
    lists,
  };
  return { options, shown: () => shown, loads, bump: () => lists.ask() };
}

describe('saveFromRail', () => {
  it('shows the change at once, then the host’s list', async () => {
    const t = setup([project('Loom', true), project('Weave')]);
    let during: Project[] = [];
    await saveFromRail(t.options, [project('Loom', true)], async () => {
      during = t.shown();
    });
    expect(during.map((p) => p.pinned)).toEqual([true]);
    expect(t.loads).toHaveLength(1);
    expect(t.shown().map((p) => p.name)).toEqual(['Loom', 'Weave']);
  });

  it('shows the projects as they were when the save fails', async () => {
    const t = setup([]);
    await expect(
      saveFromRail(t.options, [project('Loom', true)], async () => {
        throw new Error('refused');
      }),
    ).rejects.toThrow('refused');
    expect(t.shown()).toEqual([project('Loom')]);
    expect(t.loads).toHaveLength(0);
  });

  it('leaves a newer change alone when an older save fails or ends', async () => {
    const t = setup([project('Host')]);
    await expect(
      saveFromRail(t.options, [project('Loom', true)], async () => {
        t.options.set([project('Newer')]);
        t.bump();
        throw new Error('refused');
      }),
    ).rejects.toThrow('refused');
    expect(t.shown().map((p) => p.name)).toEqual(['Newer']);
    await saveFromRail(t.options, [project('Loom', true)], async () => {
      t.bump();
    });
    expect(t.loads).toHaveLength(0);
  });
});
