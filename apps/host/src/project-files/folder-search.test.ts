import type {
  FolderSearchSettings,
  Project,
  RpcResult,
} from '@ariadne/contracts';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startHost, type RunningHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { createHostToken } from '../token.ts';

let dir: string;
let host: RunningHost | undefined;
let client: Awaited<ReturnType<typeof connectClient>>;
const token = createHostToken();

/** A folder with one file that holds `word`. */
function folderWith(name: string, word: string): string {
  const folder = join(dir, name);
  mkdirSync(folder);
  writeFileSync(join(folder, 'notes.md'), `# Notes\n\nThe ${word} plan.\n`);
  return folder;
}

const indexFiles = () =>
  existsSync(join(dir, 'data', 'folder-index'))
    ? readdirSync(join(dir, 'data', 'folder-index')).filter((name) =>
        name.endsWith('.sqlite'),
      )
    : [];

async function call<T>(method: string, params?: unknown): Promise<T> {
  const answer = await client.call(method, params);
  if ('error' in answer) throw new Error(answer.error.message);
  return result<T>(answer);
}

const settings = () =>
  call<FolderSearchSettings>('projectFiles.searchSettings', {});

/** Waits until every folder that is read is ready. */
async function ready(): Promise<FolderSearchSettings> {
  let now: FolderSearchSettings | undefined;
  await vi.waitFor(
    async () => {
      now = await settings();
      expect(
        now.folders.every((each) => !each.on || each.index.state === 'ready'),
      ).toBe(true);
    },
    { timeout: 10_000, interval: 50 },
  );
  if (!now) throw new Error('No settings');
  return now;
}

const hits = async (projectId: string, query: string) =>
  (
    await call<RpcResult<'projectFiles.searchText'>>(
      'projectFiles.searchText',
      { projectId, query },
    )
  ).hits.map((hit) => hit.within);

beforeEach(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'ariadne-folder-search-')));
  host = await startHost({
    databasePath: join(dir, 'data', 'workspace.sqlite'),
    token,
    port: 0,
    folderReadDelayMs: 0,
  });
  client = await connectClient(host.url, token);
});

afterEach(async () => {
  client.socket.close();
  await host?.close();
  host = undefined;
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('Folder search settings', () => {
  it('lists each linked folder once, read, with its projects and disk use', async () => {
    const shared = folderWith('Shared', 'lantern');
    await call<Project>('projects.create', {
      name: 'Ember',
      folders: [shared],
    });
    await call<Project>('projects.create', {
      name: 'Hollow',
      folders: [shared],
    });
    const now = await ready();
    expect(now.newFolders).toBe(true);
    expect(now.folders).toHaveLength(1);
    expect(now.folders[0]).toMatchObject({
      folder: shared,
      projects: ['Ember', 'Hollow'],
      on: true,
      index: { state: 'ready', files: 1 },
    });
    expect(now.folders[0]?.bytes).toBeGreaterThan(0);
  });

  it('deletes a folder’s index when it is switched off, and its hits stop showing', async () => {
    const folder = folderWith('Ember', 'lantern');
    const project = await call<Project>('projects.create', {
      name: 'Ember',
      folders: [folder],
    });
    await ready();
    expect(await hits(project.id, 'lantern')).toEqual(['notes.md']);
    expect(indexFiles()).toHaveLength(1);

    const off = await call<FolderSearchSettings>(
      'projectFiles.setFolderSearch',
      { folder, on: false },
    );
    expect(off.folders[0]).toMatchObject({
      on: false,
      index: { state: 'off' },
      bytes: 0,
    });
    await vi.waitFor(() => {
      expect(indexFiles()).toEqual([]);
    });
    const answer = await call<RpcResult<'projectFiles.searchText'>>(
      'projectFiles.searchText',
      { projectId: project.id, query: 'lantern' },
    );
    expect(answer.hits).toEqual([]);
    expect(answer.folders).toEqual([{ folder, state: 'off' }]);

    // On again: read from the start.
    await call('projectFiles.setFolderSearch', { folder, on: true });
    await ready();
    expect(await hits(project.id, 'lantern')).toEqual(['notes.md']);
  });

  it('never reads a folder linked while new folders are off', async () => {
    const before = folderWith('Before', 'lantern');
    const after = folderWith('After', 'lantern');
    const project = await call<Project>('projects.create', {
      name: 'Ember',
      folders: [before],
    });
    await ready();
    const changed = await call<FolderSearchSettings>(
      'projectFiles.setSearchNewFolders',
      { on: false },
    );
    expect(changed.newFolders).toBe(false);
    await call('projects.addFolder', { id: project.id, path: after });
    const fresh = folderWith('Fresh', 'lantern');
    await call('projects.create', { name: 'Spark', folders: [fresh] });
    // A second project linking the same folder keeps its choice.
    await call('projects.create', { name: 'Hollow', folders: [before] });
    const now = await ready();
    expect(now.folders.map(({ folder, on }) => ({ folder, on }))).toEqual([
      { folder: before, on: true },
      { folder: after, on: false },
      { folder: fresh, on: false },
    ]);
    expect(indexFiles()).toHaveLength(1);
    expect(await hits(project.id, 'lantern')).toEqual(['notes.md']);
  });

  it('reads a folder again from the start', async () => {
    const folder = folderWith('Ember', 'lantern');
    const project = await call<Project>('projects.create', {
      name: 'Ember',
      folders: [folder],
    });
    const notes = join(folder, 'notes.md');
    // A whole second, so setting it again gives the very same time.
    utimesSync(notes, 1_700_000_000, 1_700_000_000);
    await ready();
    // Same size and modified time: only a read from the start sees it.
    writeFileSync(notes, '# Notes\n\nThe beacons plan.\n');
    utimesSync(notes, 1_700_000_000, 1_700_000_000);
    await call('projectFiles.readAgain', { folder });
    const now = await ready();
    expect(now.folders[0]?.index).toMatchObject({ state: 'ready', files: 1 });
    expect(await hits(project.id, 'beacons')).toEqual(['notes.md']);
  });

  it('refuses to read again a folder that is off or not linked', async () => {
    const folder = folderWith('Ember', 'lantern');
    await call<Project>('projects.create', {
      name: 'Ember',
      folders: [folder],
    });
    await call('projectFiles.setFolderSearch', { folder, on: false });
    await expect(call('projectFiles.readAgain', { folder })).rejects.toThrow(
      /off/,
    );
    await expect(
      call('projectFiles.setFolderSearch', {
        folder: join(dir, 'Elsewhere'),
        on: true,
      }),
    ).rejects.toThrow(/No project links/);
  });
});

/** A Unity project outside Git, its generated `Library` holding `word` too. */
function unityProject(word: string): string {
  const folder = join(dir, 'Ember Run');
  const files = {
    'ProjectSettings/ProjectVersion.txt': 'm_EditorVersion: 6000.0.1f1\n',
    'Assets/Director.cs': `class Director { // ${word}\n}\n`,
    'Assets/Director.cs.meta': `guid: ${word}\n`,
    'Assets/ThirdParty/Tween.cs': `class Tween { // ${word}\n}\n`,
    'Library/Bee/cache.txt': `${word} cached\n`,
  };
  for (const [path, text] of Object.entries(files)) {
    const full = join(folder, ...path.split('/'));
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, text);
  }
  return folder;
}

const names = async (projectId: string, query: string) =>
  (
    await call<RpcResult<'projectFiles.search'>>('projectFiles.search', {
      projectId,
      query,
    })
  ).files
    .map((file) => file.within)
    .sort();

/** Waits until search inside files finds `query` in exactly `expected`. */
async function hitsBecome(
  projectId: string,
  query: string,
  expected: string[],
) {
  await vi.waitFor(
    async () => {
      expect((await hits(projectId, query)).sort()).toEqual(expected);
    },
    { timeout: 10_000, interval: 50 },
  );
}

describe('Leaving folders out of search', () => {
  it('leaves out a Unity project’s Library until it is switched back on', async () => {
    const folder = unityProject('lantern');
    const project = await call<Project>('projects.create', {
      name: 'Ember',
      folders: [folder],
    });
    const before = await ready();
    expect(before.folders[0]?.generated).toEqual([
      { within: 'Library', project: 'Unity', searched: false },
    ]);
    expect(await names(project.id, 'cache')).toEqual([]);
    await hitsBecome(project.id, 'lantern', [
      'Assets/Director.cs',
      'Assets/Director.cs.meta',
      'Assets/ThirdParty/Tween.cs',
    ]);

    const on = await call<FolderSearchSettings>(
      'projectFiles.setGeneratedSearch',
      { folder, within: 'Library', searched: true },
    );
    expect(on.folders[0]?.generated).toEqual([
      { within: 'Library', project: 'Unity', searched: true },
    ]);
    expect(await names(project.id, 'cache')).toEqual(['Library/Bee/cache.txt']);
    await hitsBecome(project.id, 'lantern', [
      'Assets/Director.cs',
      'Assets/Director.cs.meta',
      'Assets/ThirdParty/Tween.cs',
      'Library/Bee/cache.txt',
    ]);
  });

  it('leaves out a folder from Files and a pattern from Settings, in both searches', async () => {
    const folder = unityProject('lantern');
    const project = await call<Project>('projects.create', {
      name: 'Ember',
      folders: [folder],
    });
    await ready();
    const thirdParty = join(folder, 'Assets', 'ThirdParty');
    await call('projectFiles.leaveOut', {
      projectId: project.id,
      path: thirdParty,
      leftOut: true,
    });
    const patterned = await call<FolderSearchSettings>(
      'projectFiles.setLeftOut',
      { folder, rule: '*.meta', leftOut: true },
    );
    expect(patterned.folders[0]?.leftOut).toEqual([
      '/Assets/ThirdParty/',
      '*.meta',
    ]);
    expect(await names(project.id, 'tween')).toEqual([]);
    expect(await names(project.id, 'director')).toEqual(['Assets/Director.cs']);
    await hitsBecome(project.id, 'lantern', ['Assets/Director.cs']);

    // Files marks the folder, and the generated one beside it.
    const listing = await call<RpcResult<'projectFiles.list'>>(
      'projectFiles.list',
      { projectId: project.id, path: join(folder, 'Assets') },
    );
    expect(
      listing.entries.find((entry) => entry.name === 'ThirdParty')?.leftOut,
    ).toBe(true);
    const top = await call<RpcResult<'projectFiles.list'>>(
      'projectFiles.list',
      { projectId: project.id, path: folder },
    );
    expect(
      top.entries.filter((entry) => entry.leftOut).map((entry) => entry.name),
    ).toEqual(['Library']);

    // Search it again from Files.
    await call('projectFiles.leaveOut', {
      projectId: project.id,
      path: thirdParty,
      leftOut: false,
    });
    expect(await names(project.id, 'tween')).toEqual([
      'Assets/ThirdParty/Tween.cs',
    ]);
    await hitsBecome(project.id, 'lantern', [
      'Assets/Director.cs',
      'Assets/ThirdParty/Tween.cs',
    ]);
  });

  it('refuses to search a folder again while a pattern still leaves it out', async () => {
    const folder = unityProject('lantern');
    const project = await call<Project>('projects.create', {
      name: 'Ember',
      folders: [folder],
    });
    await call('projectFiles.setLeftOut', {
      folder,
      rule: 'Third*/',
      leftOut: true,
    });
    await expect(
      call('projectFiles.leaveOut', {
        projectId: project.id,
        path: join(folder, 'Assets', 'ThirdParty'),
        leftOut: false,
      }),
    ).rejects.toThrow('“Third*/” in Settings › Data › Folder search');
    await expect(
      call('projectFiles.leaveOut', {
        projectId: project.id,
        path: folder,
        leftOut: true,
      }),
    ).rejects.toThrow('Switch a linked folder off');
    expect((await settings()).folders[0]?.leftOut).toEqual(['Third*/']);
  });

  it('keeps one set of rules for a folder, in every project that links it', async () => {
    const folder = unityProject('lantern');
    await call<Project>('projects.create', {
      name: 'Ember',
      folders: [folder],
    });
    await call('projectFiles.setLeftOut', {
      folder,
      rule: '*.meta',
      leftOut: true,
    });
    const other = await call<Project>('projects.create', {
      name: 'Tools',
      folders: [folder],
    });
    expect(await names(other.id, 'director')).toEqual(['Assets/Director.cs']);
    const removed = await call<FolderSearchSettings>(
      'projectFiles.setLeftOut',
      { folder, rule: '*.meta', leftOut: false },
    );
    expect(removed.folders).toHaveLength(1);
    expect(removed.folders[0]?.leftOut).toEqual([]);
    expect(await names(other.id, 'director')).toEqual([
      'Assets/Director.cs',
      'Assets/Director.cs.meta',
    ]);
  });
});
