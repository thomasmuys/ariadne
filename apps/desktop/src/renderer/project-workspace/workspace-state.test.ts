import type { Project, ProjectWorkspace } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  folderName,
  readyProblems,
  repositoriesTile,
} from './workspace-state.ts';

const ID = '00000000-0000-4000-a000-000000000001';
const OTHER = '00000000-0000-4000-a000-000000000002';
const NOW = '2026-12-12T00:00:00.000Z';

const project = (
  folders: { path: string; missing?: boolean }[],
  archivedAt: string | null = null,
): Project => ({
  id: ID,
  name: 'Game',
  icon: '',
  color: null,
  pinned: false,
  position: 0,
  folders: folders.map(({ path, missing = false }) => ({ path, missing })),
  ai: null,
  identityId: null,
  cloudRuns: false,
  codexCloudRuns: false,
  archivedAt,
  createdAt: NOW,
  updatedAt: NOW,
});

const found = (
  folders: ProjectWorkspace['folders'],
  projectId = ID,
): ProjectWorkspace => ({ projectId, folders, git: true });

describe('readyProblems', () => {
  it('asks only for a restore while the project is archived', () => {
    expect(readyProblems(project([], NOW), undefined)).toEqual([
      { kind: 'archived' },
    ]);
  });

  it('asks for a folder when none is linked and none is shared', () => {
    const p = project([]);
    const none = { projectId: p.id, state: 'none' as const };
    expect(readyProblems(p, undefined, none)).toEqual([{ kind: 'noFolder' }]);
    // Not before the shared folder is known, unless it can't be.
    expect(readyProblems(p, undefined)).toEqual([]);
    expect(readyProblems(p, undefined, undefined, true)).toEqual([
      { kind: 'noFolder' },
    ]);
  });

  it('names each linked folder that is gone, as the host found it', () => {
    const p = project([{ path: '/work/game' }, { path: '/mnt/art' }]);
    expect(
      readyProblems(
        p,
        found([
          { state: 'folder', path: '/work/game' },
          { state: 'missing', path: '/mnt/art' },
        ]),
      ),
    ).toEqual([{ kind: 'folderMissing', path: '/mnt/art' }]);
  });

  it('goes by the project until the host answers for it', () => {
    const p = project([{ path: '/work/game', missing: true }]);
    expect(readyProblems(p, undefined)).toEqual([
      { kind: 'folderMissing', path: '/work/game' },
    ]);
    // Another project's answer says nothing about this one.
    expect(
      readyProblems(p, found([{ state: 'folder', path: '/work/game' }], OTHER)),
    ).toEqual([{ kind: 'folderMissing', path: '/work/game' }]);
  });

  it('is empty when agents have what they need', () => {
    const p = project([{ path: '/work/game' }]);
    expect(
      readyProblems(
        p,
        found([
          {
            state: 'repository',
            path: '/work/game',
            root: '/work/game',
            branch: 'main',
          },
        ]),
      ),
    ).toEqual([]);
  });
});

describe('folderName', () => {
  it('takes the last part of a path on any system', () => {
    expect(folderName('/home/thomas/Code/game')).toBe('game');
    expect(folderName('C:\\Code\\game\\')).toBe('game');
    expect(folderName('/')).toBe('/');
  });
});

describe('repositoriesTile', () => {
  it('offers to link a folder when none is', () => {
    expect(repositoriesTile(project([]), undefined)).toEqual({
      status: 'Link a folder or repository',
      empty: true,
      lines: [],
    });
  });

  it('lists the folders while the host looks', () => {
    expect(
      repositoriesTile(project([{ path: '/work/game' }]), undefined),
    ).toEqual({
      status: 'Checking…',
      empty: false,
      lines: [
        {
          path: '/work/game',
          name: 'game',
          detail: '',
          branch: false,
          missing: false,
        },
      ],
    });
  });

  it('counts repositories once however many of their folders are linked', () => {
    const p = project([
      { path: '/work/game/client' },
      { path: '/work/game/server' },
      { path: '/work/notes' },
      { path: '/mnt/art' },
    ]);
    const tile = repositoriesTile(
      p,
      found([
        {
          state: 'repository',
          path: '/work/game/client',
          root: '/work/game',
          branch: 'main',
        },
        {
          state: 'repository',
          path: '/work/game/server',
          root: '/work/game',
          branch: null,
        },
        { state: 'folder', path: '/work/notes' },
        { state: 'missing', path: '/mnt/art' },
      ]),
    );
    expect(tile.status).toBe('1 repository, 1 folder, 1 folder not found');
    expect(
      tile.lines.map(({ name, detail, missing }) => [name, detail, missing]),
    ).toEqual([
      ['client', 'main', false],
      ['server', 'No branch checked out', false],
      ['notes', 'Folder', false],
      ['art', 'Not found', true],
    ]);
  });

  it('says repositories in the plural', () => {
    const p = project([{ path: '/a' }, { path: '/b' }]);
    expect(
      repositoriesTile(
        p,
        found([
          { state: 'repository', path: '/a', root: '/a', branch: 'main' },
          { state: 'repository', path: '/b', root: '/b', branch: 'main' },
        ]),
      ).status,
    ).toBe('2 repositories');
  });

  it('follows folders linked or unlinked since the host looked', () => {
    const p = project([{ path: '/a' }, { path: '/c' }]);
    const tile = repositoriesTile(
      p,
      found([
        { state: 'folder', path: '/a' },
        { state: 'folder', path: '/b' },
      ]),
    );
    expect(tile.status).toBe('1 folder');
    expect(tile.lines.map(({ path, detail }) => [path, detail])).toEqual([
      ['/a', 'Folder'],
      ['/c', ''],
    ]);
  });
});
