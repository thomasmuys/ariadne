import { PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { CalendarStore } from '../calendars/store.ts';
import { ConversationStore } from '../conversations/store.ts';
import { openDatabase } from '../db/index.ts';
import { MailStore } from '../mail/store.ts';
import { openWorkspace } from '../workspace.ts';
import { seedWorkspace } from './seed.ts';
import { SEEDED, type WorkspaceSizes } from './sizes.ts';

const SMALL: WorkspaceSizes = {
  pages: 60,
  pageDepth: 3,
  longPageParagraphs: 1_500,
  pageLinks: 10,
  trashedPages: 4,
  images: 12,
  imagesPerPage: 5,
  files: 6,
  largeFiles: 1,
  largeFileBytes: 64 * 1024,
  tasks: 90,
  projects: 3,
  labels: 4,
  sprints: 12,
  runs: 5,
  runEvents: 6,
  longRunEvents: 250,
  conversations: 3,
  conversationMessages: 4,
  folderFiles: [230, 40],
  calendarEvents: 20,
  mails: 25,
  usageEntries: 120,
  databaseRows: 8,
  databaseProperties: 12,
};

const NOW = new Date('2026-12-10T12:00:00Z');
const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

function seeded() {
  const opened = openDatabase(':memory:');
  const workspace = openWorkspace(opened.db, {});
  const root = mkdtempSync(join(tmpdir(), 'seed-test-'));
  folders.push(root);
  const result = seedWorkspace({
    db: opened.db,
    workspace,
    sizes: SMALL,
    foldersRoot: root,
    now: NOW,
  });
  return {
    db: opened.db,
    close: () => opened.close(),
    workspace,
    result,
  };
}

/** Counts files below `folder`, leaving out the benchmark's own marker. */
function countFiles(folder: string): number {
  return readdirSync(folder, { recursive: true, withFileTypes: true }).filter(
    (entry) => entry.isFile() && !entry.name.startsWith('.'),
  ).length;
}

describe('seedWorkspace', () => {
  it('makes every page, nested no deeper than asked, some in the trash', () => {
    const { workspace, result, close } = seeded();
    const live = workspace.pages.list();
    // The big database and its rows come on top.
    expect(live).toHaveLength(
      SMALL.pages - SMALL.trashedPages + 1 + SMALL.databaseRows,
    );
    expect(workspace.pages.trash.list()).toHaveLength(SMALL.trashedPages);
    const byId = new Map(live.map((page) => [page.id, page]));
    const depth = (id: string | null): number =>
      id === null ? 0 : 1 + depth(byId.get(id)?.parentId ?? null);
    expect(Math.max(...live.map((page) => depth(page.id)))).toBe(
      SMALL.pageDepth,
    );
    expect(live.map((page) => page.title)).toEqual(
      expect.arrayContaining([
        SEEDED.longPage,
        SEEDED.imagesPage,
        ...result.pageTitles,
      ]),
    );
    close();
  });

  it('makes the big database with values in every row', () => {
    const { workspace, result, close } = seeded();
    const table = workspace.databases.table(result.databaseId);
    expect(table.properties).toHaveLength(SMALL.databaseProperties);
    expect(table.rows).toHaveLength(SMALL.databaseRows);
    // Every property holds a value, but an unticked checkbox, which is none.
    for (const row of table.rows) {
      expect(Object.keys(row.values).length).toBeGreaterThanOrEqual(
        SMALL.databaseProperties - 1,
      );
    }
    close();
  });

  it('writes the long page, links, images and files into pages', () => {
    const { db, workspace, result, close } = seeded();
    const long = new Y.Doc();
    Y.applyUpdate(long, workspace.pages.load(result.longPageId));
    expect(long.getXmlFragment(PAGE_CONTENT_FIELD).length).toBe(
      SMALL.longPageParagraphs,
    );
    const links = db.$client
      .prepare('SELECT count(*) AS n FROM page_links')
      .get() as { n: number };
    expect(links.n).toBe(SMALL.pageLinks);
    const files = db.$client
      .prepare(
        "SELECT sum(type = 'image/png') AS images, sum(type = 'application/pdf') AS docs, max(size) AS largest FROM files",
      )
      .get() as { images: number; docs: number; largest: number };
    expect(files).toEqual({
      images: SMALL.images,
      docs: SMALL.files,
      largest: SMALL.largeFileBytes,
    });
    close();
  });

  it('spreads tasks over the projects with epics, subtasks, fields and sprints', () => {
    const { workspace, close } = seeded();
    const tasks = workspace.tasks.list();
    expect(tasks).toHaveLength(SMALL.tasks);
    expect(new Set(tasks.map((task) => task.projectId)).size).toBe(
      SMALL.projects,
    );
    const byId = new Map(tasks.map((task) => [task.id, task]));
    const subtasks = tasks.filter(
      (task) => byId.get(task.parentId ?? '')?.kind === 'task',
    );
    expect(subtasks.length).toBeGreaterThan(0);
    expect(tasks.some((task) => task.kind === 'epic')).toBe(true);
    expect(tasks.some((task) => task.sprintId !== null)).toBe(true);
    expect(tasks.some((task) => task.labels.length > 0)).toBe(true);
    expect(
      tasks.some((task) => Object.keys(task.fieldValues).length === 3),
    ).toBe(true);
    expect(workspace.tasks.sprints.list()).toHaveLength(SMALL.sprints);
    close();
  });

  it('adds runs, the newest with the most events, and the rest of a year of use', () => {
    const { db, close } = seeded();
    const runs = db.$client
      .prepare(
        'SELECT r.title, count(e.id) AS events FROM agent_runs r JOIN agent_run_events e ON e.run_id = r.id GROUP BY r.id ORDER BY r.created_at DESC',
      )
      .all() as { title: string; events: number }[];
    expect(runs).toHaveLength(SMALL.runs);
    expect(runs[0]).toEqual({
      title: SEEDED.longRun,
      events: SMALL.longRunEvents,
    });
    expect(runs[1]?.events).toBe(SMALL.runEvents);
    const conversations = new ConversationStore(db, () => NOW);
    expect(conversations.list()).toHaveLength(SMALL.conversations);
    const first = conversations.list()[0];
    expect(conversations.messages(first?.id ?? '')).toHaveLength(
      SMALL.conversationMessages,
    );
    expect(new MailStore(db).list()).toHaveLength(SMALL.mails);
    const events = new CalendarStore(db, () => NOW).events(
      '2026-11-01T00:00:00Z',
      '2027-01-01T00:00:00Z',
    );
    expect(events).toHaveLength(SMALL.calendarEvents);
    const usage = db.$client
      .prepare(
        'SELECT count(*) AS entries, (SELECT sum(turns) FROM usage_slices) AS turns FROM usage_entries',
      )
      .get();
    expect(usage).toEqual({
      entries: SMALL.usageEntries,
      turns: SMALL.usageEntries,
    });
    close();
  });

  it('links folders of the asked sizes to the first project', () => {
    const { workspace, result, close } = seeded();
    expect(result.folders.map(countFiles)).toEqual(SMALL.folderFiles);
    const project = workspace.projects.get(result.filesProjectId);
    expect(project.name).toBe(SEEDED.filesProject);
    expect(project.folders.map((folder) => folder.path)).toEqual(
      result.folders,
    );
    const names = readdirSync(result.folders[0] ?? '', { recursive: true });
    for (const name of result.folderFileNames) {
      expect(names.some((path) => String(path).endsWith(name))).toBe(true);
    }
    close();
  });

  it('fills the linked files with code to search, and leaves images binary', () => {
    const { result, close } = seeded();
    const folder = result.folders[0] ?? '';
    const files = readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
      .map((entry) => ({
        name: entry.name,
        bytes: readFileSync(join(entry.parentPath, entry.name)),
      }));
    for (const { name, bytes } of files) {
      expect(bytes.includes(0), name).toBe(/\.(png|wav)$/.test(name));
    }
    expect(result.folderCodeNames).toHaveLength(5);
    for (const code of result.folderCodeNames) {
      const holding = files.filter(({ bytes }) => bytes.includes(code));
      expect(holding.map(({ name }) => name)).toEqual([
        expect.stringMatching(/\.ts$/),
      ]);
    }
    close();
  });
});
