import { PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { fromMarkdown } from '../markdown/parse.ts';
import { toMarkdown } from '../markdown/write.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import { TaskStore } from '../tasks/store.ts';
import { FILES_FRESH_MS, ProjectFiles, SHARED_FRESH_MS } from './browse.ts';

let database: OpenedDatabase;
let pages: PageStore;
let projects: ProjectStore;
let files: ProjectFiles;
let scratch: string;
/** The project's linked folder, a Git repository. */
let repo: string;
let projectId: string;
let clock: number;

function write(path: string, text = ''): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  projects = new ProjectStore(database.db, pages, new TaskStore(database.db));
  clock = 0;
  files = new ProjectFiles({
    projects,
    pages,
    index: { search: () => Promise.reject(new Error('Not searched here')) },
    searched: () => new Set(),
    now: () => clock,
  });
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'ariadne-files-')));
  repo = join(scratch, 'game');
  write(join(repo, 'README.md'));
  write(join(repo, 'notes.txt'));
  write(join(repo, '.env'));
  write(join(repo, 'src', 'Main.ts'));
  write(join(repo, 'src', 'main-menu.ts'));
  write(join(repo, 'build', 'main.js'));
  write(join(repo, '.gitignore'), 'build/\n.env\n');
  execFileSync('git', ['init', '-q'], { cwd: repo });
  projectId = projects.create('Game', '', [repo]).id;
});

afterEach(() => {
  database.close();
  rmSync(scratch, { recursive: true, force: true });
});

const names = (entries: { name: string; kind: string }[]) =>
  entries.map((entry) => `${entry.kind === 'folder' ? '/' : ''}${entry.name}`);

describe('ProjectFiles.list', () => {
  it('lists folders first, then files, without .git and folders Git ignores', async () => {
    const { entries, truncated } = await files.list(projectId, repo);
    // Ignored files still show: only ignored folders are left out.
    expect(names(entries)).toEqual([
      '/src',
      '.env',
      '.gitignore',
      'notes.txt',
      'README.md',
    ]);
    expect(entries[0]).toEqual({
      name: 'src',
      path: join(repo, 'src'),
      kind: 'folder',
    });
    expect(truncated).toBe(false);
  });

  it('lists a folder inside, and shows everything outside Git', async () => {
    const plain = join(scratch, 'art');
    write(join(plain, 'build', 'sprite.png'));
    write(join(plain, 'node_modules', 'x.js'));
    projects.addFolder(projectId, plain);
    expect(names((await files.list(projectId, plain)).entries)).toEqual([
      '/build',
      '/node_modules',
    ]);
    expect(
      names((await files.list(projectId, join(repo, 'src'))).entries),
    ).toEqual(['main-menu.ts', 'Main.ts']);
  });

  it('refuses paths outside the linked folders, also through `..` and links', async () => {
    write(join(scratch, 'secret', 'key.txt'));
    symlinkSync(join(scratch, 'secret'), join(repo, 'out'));
    symlinkSync(join(repo, 'src'), join(repo, 'source'));
    await expect(files.list(projectId, scratch)).rejects.toThrow(
      'not in this project',
    );
    await expect(
      files.list(projectId, join(repo, '..', 'secret')),
    ).rejects.toThrow('not in this project');
    await expect(files.list(projectId, join(repo, 'out'))).rejects.toThrow(
      'not in this project',
    );
    await expect(files.list(projectId, 'game/src')).rejects.toThrow('absolute');
    // A link that stays inside shows; one that leads out does not.
    expect(names((await files.list(projectId, repo)).entries)).toContain(
      '/source',
    );
    expect(names((await files.list(projectId, repo)).entries)).not.toContain(
      '/out',
    );
  });

  it('refuses a folder another project links', async () => {
    const other = projects.create('Other', '', []).id;
    await expect(files.list(other, repo)).rejects.toThrow(
      'not in this project',
    );
  });
});

describe('ProjectFiles.search', () => {
  it('finds files by name, ignoring case, whole names and starts first', async () => {
    write(join(repo, 'docs', 'main.ts'));
    const { files: found, truncated } = await files.search(projectId, 'MAIN');
    expect(found.map((file) => file.within)).toEqual([
      'src/Main.ts',
      'docs/main.ts',
      'src/main-menu.ts',
    ]);
    expect(found[0]).toEqual({
      name: 'Main.ts',
      path: join(repo, 'src', 'Main.ts'),
      folder: repo,
      within: 'src/Main.ts',
    });
    expect(truncated).toBe(false);
  });

  it('skips what Git ignores, and package folders outside Git', async () => {
    expect((await files.search(projectId, 'env')).files).toEqual([]);
    const plain = join(scratch, 'art');
    write(join(plain, 'node_modules', 'main.js'));
    write(join(plain, 'old', 'main.png'));
    projects.addFolder(projectId, plain);
    const found = await files.search(projectId, 'main.');
    // Both names start with it: the shorter path comes first.
    expect(found.files.map((file) => file.path)).toEqual([
      join(repo, 'src', 'Main.ts'),
      join(plain, 'old', 'main.png'),
    ]);
  });

  it('never runs a program the repository names for Git to call', async () => {
    const marker = join(scratch, 'ran');
    const hook = join(scratch, 'monitor.sh');
    write(hook, `#!/bin/sh\ntouch ${marker}\n`);
    chmodSync(hook, 0o755);
    execFileSync('git', ['config', 'core.fsmonitor', hook], { cwd: repo });
    await files.list(projectId, repo);
    await files.search(projectId, 'main');
    expect(existsSync(marker)).toBe(false);
  });

  it('reads a folder again once its list is stale', async () => {
    await files.search(projectId, 'notes');
    write(join(repo, 'notes-2.txt'));
    expect((await files.search(projectId, 'notes-2')).files).toEqual([]);
    clock += FILES_FRESH_MS;
    expect((await files.search(projectId, 'notes-2')).files).toHaveLength(1);
  });
});

describe('ProjectFiles.locate', () => {
  it('finds a linked file where it really is, and refuses anything else', async () => {
    symlinkSync(join(repo, 'notes.txt'), join(repo, 'link.txt'));
    expect(await files.locate(join(repo, 'link.txt'))).toEqual({
      path: join(repo, 'notes.txt'),
      executable: false,
    });
    write(join(repo, 'tools', 'build'));
    chmodSync(join(repo, 'tools', 'build'), 0o755);
    expect(await files.locate(join(repo, 'tools', 'build'))).toEqual({
      path: join(repo, 'tools', 'build'),
      executable: process.platform !== 'win32',
    });
    // A folder is found as a program: shown in its parent, never opened.
    expect(await files.locate(join(repo, 'src'))).toEqual({
      path: join(repo, 'src'),
      executable: true,
    });
    await expect(files.locate(join(repo, 'gone.txt'))).rejects.toThrow(
      'not on this computer',
    );
    write(join(scratch, 'other.txt'));
    await expect(files.locate(join(scratch, 'other.txt'))).rejects.toThrow(
      'not in this project',
    );
  });
});

describe('a project’s shared folder', () => {
  it('is browsed, found by name and opened like a linked folder', async () => {
    const shared = join(scratch, 'Shared');
    write(join(shared, 'reports', 'weekly-report.md'));
    write(join(repo, 'weekly-plan.md'));
    const withShared = new ProjectFiles({
      projects,
      pages,
      index: { search: () => Promise.reject(new Error('Not searched here')) },
      searched: () => new Set(),
      now: () => clock,
      shared: {
        pathOf: (id) => (id === projectId ? shared : null),
        allPaths: () => [shared],
      },
    });
    const found = await withShared.search(projectId, 'weekly-r');
    expect(found.files.map((file) => file.path)).toEqual([
      join(shared, 'reports', 'weekly-report.md'),
    ]);
    expect(
      (await withShared.list(projectId, shared)).entries.map((e) => e.name),
    ).toEqual(['reports']);
    expect(
      await withShared.locate(join(shared, 'reports', 'weekly-report.md')),
    ).toMatchObject({ executable: false });
    await expect(
      files.locate(join(shared, 'reports', 'weekly-report.md')),
    ).rejects.toThrow('not in this project');
    // `@` in a chat looks in the shared folder alone.
    const everywhere = await withShared.search(projectId, 'weekly');
    expect(everywhere.files.map((file) => file.name).sort()).toEqual([
      'weekly-plan.md',
      'weekly-report.md',
    ]);
    const sharedOnly = await withShared.search(projectId, 'weekly', true);
    expect(sharedOnly.files.map((file) => file.name)).toEqual([
      'weekly-report.md',
    ]);
    // A file just added there is offered within a second, not after 30.
    write(join(shared, 'weekly-notes.md'));
    clock += SHARED_FRESH_MS;
    const added = await withShared.search(projectId, 'weekly', true);
    expect(added.files.map((file) => file.name).sort()).toEqual([
      'weekly-notes.md',
      'weekly-report.md',
    ]);
  });
});

describe('ProjectFiles.linkInPage', () => {
  function content(id: string): Y.Doc {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, pages.load(id));
    return doc;
  }

  it('adds a chip that opens the file to the end of the page, as a file link for agents', async () => {
    const page = pages.create(null, 'Notes');
    const path = join(repo, 'src', 'Main.ts');
    await files.linkInPage(projectId, path, page.id);
    const doc = content(page.id);
    const last = doc.getXmlFragment(PAGE_CONTENT_FIELD).toArray().at(-1);
    const chip = (last as Y.XmlElement).firstChild as Y.XmlElement;
    expect(chip.nodeName).toBe('fileLink');
    expect(chip.getAttributes()).toEqual({ path, title: 'Main.ts' });
    const href = pathToFileURL(path).href;
    expect(toMarkdown(doc)).toBe(`[Main.ts](${href})`);
    // And back: agents write the same link to make the chip.
    const back = new Y.Doc();
    const blocks = back.getXmlFragment(PAGE_CONTENT_FIELD);
    blocks.insert(0, fromMarkdown(`See [Main.ts](${href})`));
    const parsed = (blocks.get(0) as Y.XmlElement).get(1) as Y.XmlElement;
    expect(parsed.nodeName).toBe('fileLink');
    expect(parsed.getAttributes()).toEqual({ path, title: 'Main.ts' });
    doc.destroy();
    back.destroy();
  });

  it('keeps the line a chip points at, as `path:42` for agents and back', async () => {
    const page = pages.create(null, 'Notes');
    const path = join(repo, 'src', 'Main.ts');
    await files.linkInPage(projectId, path, page.id, 42);
    const doc = content(page.id);
    const last = doc.getXmlFragment(PAGE_CONTENT_FIELD).toArray().at(-1);
    const chip = (last as Y.XmlElement).firstChild as Y.XmlElement;
    expect(chip.getAttributes()).toEqual({ path, title: 'Main.ts', line: 42 });
    const href = `${pathToFileURL(path).href}:42`;
    expect(toMarkdown(doc)).toBe(`[Main.ts:42](${href})`);
    const back = new Y.Doc();
    const blocks = back.getXmlFragment(PAGE_CONTENT_FIELD);
    blocks.insert(0, fromMarkdown(`See [Main.ts:42](${href})`));
    const parsed = (blocks.get(0) as Y.XmlElement).get(1) as Y.XmlElement;
    expect(parsed.getAttributes()).toEqual({
      path,
      title: 'Main.ts',
      line: 42,
    });
    expect(toMarkdown(back)).toBe(`See [Main.ts:42](${href})`);
    doc.destroy();
    back.destroy();
  });

  it('refuses a file outside the project', async () => {
    const page = pages.create(null, 'Notes');
    write(join(scratch, 'other.txt'));
    await expect(
      files.linkInPage(projectId, join(scratch, 'other.txt'), page.id),
    ).rejects.toThrow('not in this project');
  });
});
