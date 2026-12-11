import type { ArtifactSummary } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { ArtifactList } from './artifact-list.ts';

const artifact = (updatedAt: string, title = 'Calc'): ArtifactSummary => ({
  id: '3f0c5a52-8d0e-4c41-9d55-2b1b0c7d9e10',
  title,
  network: false,
  createdAt: '2026-12-10T09:00:00.000Z',
  updatedAt,
});

describe('ArtifactList', () => {
  it('refuses a list asked for before a change landed', () => {
    const list = new ArtifactList();
    const asked = list.fetching();
    list.put(artifact('2026-12-10T09:00:02.000Z', 'New'));
    expect(list.take([artifact('2026-12-10T09:00:01.000Z')], asked)).toBe(
      false,
    );
    expect(list.ready).toBe(false);
    expect(
      list.take([artifact('2026-12-10T09:00:02.000Z', 'New')], list.fetching()),
    ).toBe(true);
    expect(list.ready).toBe(true);
  });

  it('keeps the newer copy when an older one arrives after it', () => {
    const list = new ArtifactList();
    list.put(artifact('2026-12-10T09:00:02.000Z', 'New'));
    list.put(artifact('2026-12-10T09:00:01.000Z', 'Old'));
    expect(list.get(artifact('').id)?.title).toBe('New');
    list.remove(artifact('').id);
    expect(list.get(artifact('').id)).toBeUndefined();
  });

  it('merges an older list without undoing pushed changes', () => {
    const list = new ArtifactList();
    const other = {
      ...artifact('2026-12-10T09:00:00.000Z'),
      id: '00000000-0000-4000-8000-000000000002',
    };
    list.put(artifact('2026-12-10T09:00:02.000Z', 'New'));
    list.remove(other.id);
    list.merge([artifact('2026-12-10T09:00:01.000Z', 'Old'), other]);
    expect(list.ready).toBe(true);
    expect(list.get(artifact('').id)?.title).toBe('New');
    expect(list.get(other.id)).toBeUndefined();
  });

  it('lists every artifact, most recently changed first', () => {
    const list = new ArtifactList();
    const older = {
      ...artifact('2026-12-10T09:00:01.000Z', 'Old'),
      id: '00000000-0000-4000-8000-000000000002',
    };
    list.put(older);
    list.put(artifact('2026-12-10T09:00:02.000Z', 'New'));
    expect(list.all().map((a) => a.title)).toEqual(['New', 'Old']);
  });

  it('does not bring back one deleted before a late answer about it', () => {
    const list = new ArtifactList();
    list.remove(artifact('').id);
    list.put(artifact('2026-12-10T09:00:02.000Z', 'Renamed'));
    expect(list.get(artifact('').id)).toBeUndefined();
  });
});
