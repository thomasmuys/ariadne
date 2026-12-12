// Host speed checks in a large workspace (epic #651, issue #701). They time
// the calls behind the app's speed budgets and count what each one sends, so
// a change that sends a whole list again fails here, not only a slow one.
// The host starts reading the text of the 150,000-file folder as it
// starts, so every check below runs while that first read goes on in the
// background, as in the app's first minutes after a large folder is linked.
// The full-app benchmark (`scripts/benchmark/`) times the app itself. Only
// what the host sends is checked: a window that loads a whole list again
// after a small change event is for that benchmark to find.
import {
  LATEST_RUN_EVENTS,
  MAX_ATTENTION_RUNS,
  MAX_FILE_RESULTS,
  MAX_MENTION_PAGES,
  MAX_FOLDER_ENTRIES,
  MAX_RUN_EVENTS_PAGE,
  type AgentRun,
  type DatabaseQuery,
  type DatabaseRow,
  type DatabaseTable,
  type HostToken,
  type Page,
  type RpcResponse,
  type RpcResult,
  type Task,
} from '@ariadne/contracts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { queryRows } from '@ariadne/database';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  median,
  typicalMs,
  typicalMsAsync,
} from '../../../../test-fixtures/timing.ts';
import { openDatabase } from '../db/index.ts';
import type { Embedder } from '../embeddings.ts';
import { startHost, type RunningHost } from '../server.ts';
import { connectClient } from '../test-client.ts';
import { createHostToken } from '../token.ts';
import { openWorkspace } from '../workspace.ts';
import { BIG_DATABASE } from './parts/database.ts';
import { codeNameAt } from './parts/folders.ts';
import { seedWorkspace, type SeededWorkspace } from './seed.ts';
import { CHECKED_WORKSPACE as SIZES, SEEDED } from './sizes.ts';

/**
 * Most milliseconds a call may take, the median of a few. Loose: several
 * times what each takes today on a 4-core container (lists 10 to 50 ms,
 * searches and run events under 10 ms, a broad file search 150 ms, a
 * search inside files about 30 ms while the big folder is read), so a
 * call that starts doing far more work fails, not a busy machine.
 */
const LIMIT_MS = {
  list: 400,
  longPage: 300,
  search: 150,
  /**
   * Every word search one key in Ctrl+K asks for, together: about 15 ms
   * alone, 90 ms when mail search read the whole inbox each time (#891).
   */
  keystroke: 60,
  meaning: 500,
  runEvents: 150,
  findFile: 1_000,
  searchText: 300,
  change: 150,
  /** A value set on `BULK_ROWS` rows of the big database at once (#998). */
  bulkChange: 1_000,
  addRows: 1_000,
};

/** Rows one bulk edit changes, as the full benchmark's does. */
const BULK_ROWS = 1_000;
/**
 * Longest a bulk test may take: its rounds take 2 to 4 s on a quiet
 * machine, and a busy CI runner is 3 to 5 times slower.
 */
const BULK_TIMEOUT_MS = 30_000;
/** Most bytes the answer and event of a bulk edit take per row changed. */
const BULK_ROW_BYTES = 200;

/** Most bytes a client gets for one change to one task or page. */
const CHANGE_BYTES = 4_096;

/**
 * Most rows a change event names for one change to one task or page: the
 * rows it touched, never the whole list (#703). A move writes the moved row
 * alone (#764, #790).
 */
const CHANGE_ROWS = 1;

/** Timed calls of a read, after one warm-up call. */
const TIMES = 5;
/**
 * Timed rounds of a change, after one warm-up round. Each round makes the
 * change and puts the data back (see `typicalChanges`).
 */
const CHANGE_TIMES = 3;

/** Most bytes one database row takes with its 20 values. */
const DATABASE_ROW_BYTES = 2_048;
/** Most bytes a row page's properties and values take (#933's answer). */
const ROW_ANSWER_BYTES = 16_384;

/** Most bytes one task or page takes in a list, or one line found in a file. */
const ROW_BYTES = 1_024;

/** Files read before search inside files is timed, so it has text to find. */
const READ_FIRST = 1_000;
/** Longest wait for those, from listing the big folder to reading them. */
const READ_FIRST_MS = 20_000;

/**
 * Where the linked folder is made: the full-app benchmark's folder, kept
 * between runs, since making and deleting 150,000 files takes longer than
 * the checks and slows the disk for every other test.
 */
const FOLDERS = join(tmpdir(), 'ariadne-benchmark-folders');

/** Words hashed into a few dimensions: search by meaning without a model. */
class HashEmbedder implements Embedder {
  readonly id = 'hashed-words';
  readonly dimensions = 32;
  embed(texts: readonly string[]): Promise<Float32Array[]> {
    return Promise.resolve(
      texts.map((text) => {
        const vector = new Float32Array(this.dimensions);
        for (const word of text.toLowerCase().split(/\W+/).slice(0, 200)) {
          let hash = 0;
          for (const char of word) hash = (hash * 31 + char.charCodeAt(0)) | 0;
          vector[Math.abs(hash) % this.dimensions]! += 1;
        }
        const length = Math.hypot(...vector) || 1;
        return vector.map((value) => value / length);
      }),
    );
  }
}

type Client = Awaited<ReturnType<typeof connectClient>> & {
  /** Bytes of every message this client got, in order. */
  received: number[];
};

let root: string;
let seeded: SeededWorkspace;
let host: RunningHost;
let token: HostToken;
let app: Client;
let other: Client;

/**
 * Seeds the workspace into a file, then brings search by meaning up to
 * date. Seeding with the index following every edit takes four times as long.
 */
async function seed(databasePath: string): Promise<SeededWorkspace> {
  const opened = openDatabase(databasePath);
  try {
    const workspace = openWorkspace(opened.db, {});
    const result = seedWorkspace({
      db: opened.db,
      workspace,
      sizes: SIZES,
      foldersRoot: FOLDERS,
    });
    workspace.pages.flushHistory();
    const { semantic } = openWorkspace(opened.db, {
      embedder: new HashEmbedder(),
    });
    await semantic?.idle();
    await semantic?.close();
    return result;
  } finally {
    opened.close();
  }
}

async function connect(): Promise<Client> {
  const client = await connectClient(host.url, token);
  const received: number[] = [];
  client.socket.on('message', (data: Buffer) => received.push(data.length));
  return { ...client, received };
}

function answer<T>(response: RpcResponse): T {
  if (!('result' in response)) {
    throw new Error(`Call failed: ${JSON.stringify(response)}`);
  }
  return response.result as T;
}

/**
 * The answer to a call and the median time of `TIMES` calls after a
 * warm-up call, in ms (#1145). The warm-up fills what a first call fills
 * (task search reads new descriptions into its index once).
 */
async function timed<T>(
  method: string,
  params?: unknown,
): Promise<{ result: T; ms: number; bytes: number }> {
  let result: T | undefined;
  const ms = await typicalMsAsync(async () => {
    result = answer<T>(await app.call(method, params));
  }, TIMES);
  return {
    result: result as T,
    ms,
    // The answer to the last call: the newest message the app got.
    bytes: app.received.at(-1) ?? 0,
  };
}

type TextSearch = RpcResult<'projectFiles.searchText'>;

/**
 * Waits until the first read of the big folder has read `files` of its
 * files: a search before then has little to find.
 */
async function readAtLeast(projectId: string, files: number): Promise<void> {
  // Shorter than three letters: only the folders' states, no search.
  const params = { projectId, query: 'x' };
  const until = performance.now() + READ_FIRST_MS;
  for (;;) {
    const [folder] = answer<TextSearch>(
      await app.call('projectFiles.searchText', params),
    ).folders;
    if (folder?.state === 'ready') return;
    if (folder?.state === 'failed') throw new Error(folder.message);
    if (folder?.state === 'off') throw new Error('Search inside files is off');
    if (folder && folder.read >= files) return;
    if (performance.now() > until)
      throw new Error(
        `Read ${folder?.read ?? 0} of ${folder?.total ?? '?'} files in ${READ_FIRST_MS / 1000} s`,
      );
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/**
 * Makes one change from the app and returns what the other client got for
 * it, in bytes. A call from the other client after the change answers only
 * once every event sent before it has arrived.
 */
async function changeSeenElsewhere(
  method: string,
  params: unknown,
): Promise<Change> {
  await other.call('health');
  const from = other.received.length;
  const fromEvent = other.events.length;
  const started = performance.now();
  const response = await app.call(method, params);
  const ms = performance.now() - started;
  const result = answer(response);
  await other.call('health');
  // The last message is the answer to the second `health`.
  const events = other.received.slice(from, -1);
  const heard = other.events.slice(fromEvent);
  let rows: number | undefined = 0;
  for (const event of heard) {
    if (event.event !== 'tasks.changed' && event.event !== 'pages.changed')
      continue;
    const named = event.data.rows;
    rows =
      named && rows !== undefined
        ? rows + named.changed.length + named.removed.length
        : undefined;
  }
  return {
    method,
    result,
    ms,
    answerBytes: app.received.at(-1) ?? 0,
    eventBytes: events.reduce((sum, bytes) => sum + bytes, 0),
    events: heard.map((event) => event.event),
    rows,
  };
}

/** One change made from the app, as the other client heard of it. */
type Change = {
  method: string;
  /** The change's answer. */
  result: unknown;
  /** Milliseconds the call took: the median of the timed rounds. */
  ms: number;
  answerBytes: number;
  eventBytes: number;
  events: string[];
  /** Rows the list change events named, or undefined when one named none. */
  rows: number | undefined;
};

/**
 * Makes the changes `steps` in turn, once to warm up and `CHANGE_TIMES`
 * more, and returns each step's last change with the median time of its
 * timed rounds (#1145). One timed change failed CI whenever the shared
 * runner paused the host. The steps must leave the data as the first step
 * found it, so every round does the same work: the second half of the
 * steps undoes the first.
 */
async function typicalChanges(
  steps: readonly (readonly [method: string, params: unknown])[],
): Promise<Change[]> {
  const samples: number[][] = steps.map(() => []);
  let last: Change[] = [];
  for (let round = 0; round <= CHANGE_TIMES; round++) {
    last = [];
    for (const [at, [method, params]] of steps.entries()) {
      const change = await changeSeenElsewhere(method, params);
      if (round > 0) samples[at]?.push(change.ms);
      last.push(change);
    }
  }
  return last.map((change, at) => ({
    ...change,
    ms: median(samples[at] ?? []),
  }));
}

/** Checks a change to one task or page against its budgets. */
function expectSmallChange(change: Change, event: string): void {
  const { method } = change;
  expect.soft(change.events, method).toContain(event);
  expect.soft(change.rows, method).toBeDefined();
  expect.soft(change.rows, method).toBeLessThanOrEqual(CHANGE_ROWS);
  expect.soft(change.eventBytes, method).toBeLessThan(CHANGE_BYTES);
  expect.soft(change.answerBytes, method).toBeLessThan(CHANGE_BYTES);
  expect.soft(change.ms, method).toBeLessThan(LIMIT_MS.change);
}

/**
 * Waits for search by meaning's start: it checks every page and task once,
 * which would otherwise run under the timings.
 */
async function meaningReady(): Promise<void> {
  const query = { query: 'ready', limit: 1 };
  for (;;) {
    const { state } = answer<{ state: string }>(
      await app.call('search.meaning', query),
    );
    if (state === 'ready') return;
    if (state !== 'preparing' && state !== 'indexing') {
      throw new Error(`Search by meaning is ${state}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'speed-test-'));
  const databasePath = join(root, 'workspace.sqlite');
  seeded = await seed(databasePath);
  token = createHostToken();
  host = await startHost({
    token,
    databasePath,
    port: 0,
    embedder: new HashEmbedder(),
    semanticStartMs: 0,
    // Read at once, so every check below runs during the first read.
    folderReadDelayMs: 0,
  });
  app = await connect();
  other = await connect();
  await meaningReady();
}, 120_000);

afterAll(async () => {
  app?.socket.close();
  other?.socket.close();
  await host?.close();
  rmSync(root, { recursive: true, force: true });
});

describe('host speed in a large workspace', () => {
  it('lists every page and task once, in time', async () => {
    const pages = await timed<Page[]>('pages.list');
    // The big database and its rows are pages too.
    expect(pages.result).toHaveLength(
      SIZES.pages - SIZES.trashedPages + 1 + SIZES.databaseRows,
    );
    expect(pages.bytes / pages.result.length).toBeLessThan(ROW_BYTES);
    expect(pages.ms).toBeLessThan(LIMIT_MS.list);
    const tasks = await timed<Task[]>('tasks.list');
    expect(tasks.result).toHaveLength(SIZES.tasks);
    expect(tasks.bytes / tasks.result.length).toBeLessThan(ROW_BYTES);
    expect(tasks.ms).toBeLessThan(LIMIT_MS.list);
  });

  it('reads a project’s activity, the last week and older pages, in time', async () => {
    const projectId = seeded.filesProjectId;
    const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
    type Activity = RpcResult<'projects.activity'>;
    const week = await timed<Activity>('projects.activity', {
      projectId,
      since,
      limit: 10,
    });
    expect(week.ms).toBeLessThan(LIMIT_MS.list);
    const older = await timed<Activity>('projects.activity', {
      projectId,
      before: week.result.entries.at(-1) ?? { at: since, id: 'z' },
      limit: 20,
    });
    expect(older.ms).toBeLessThan(LIMIT_MS.list);
    expect(older.bytes).toBeLessThan(20 * ROW_BYTES);
  });

  it('loads the calendar events of a month around today in time', async () => {
    const day = (days: number) =>
      new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    const events = await timed<RpcResult<'calendars.events'>>(
      'calendars.events',
      { from: day(-20), to: day(20) },
    );
    expect(events.result).toHaveLength(SIZES.calendarEvents);
    expect(events.bytes / events.result.length).toBeLessThan(ROW_BYTES);
    expect(events.ms).toBeLessThan(LIMIT_MS.list);
  });

  it('sums 90 days of usage for the Usage view in time', async () => {
    const summary = await timed<RpcResult<'usage.summary'>>('usage.summary', {
      range: '90d',
    });
    expect(summary.result.buckets).toHaveLength(90);
    expect(summary.result.tools.length).toBeGreaterThan(1);
    expect(summary.result.turns).toBeGreaterThan(0);
    expect(summary.bytes).toBeLessThan(90 * ROW_BYTES);
    expect(summary.ms).toBeLessThan(LIMIT_MS.list);
  });

  it('filters 90 days of usage and lists its top runs in time', async () => {
    const top = await timed<RpcResult<'usage.summary'>>('usage.summary', {
      range: '90d',
      filter: { tool: 'claude', account: 'claude' },
      by: 'top',
    });
    expect(top.result.breakdown.rows.length).toBeGreaterThan(10);
    expect(top.result.tools.map((each) => each.tool)).toEqual(['claude']);
    expect(top.bytes).toBeLessThan(200 * ROW_BYTES);
    expect(top.ms).toBeLessThan(LIMIT_MS.list);
    const byDay = await timed<RpcResult<'usage.summary'>>('usage.summary', {
      range: '90d',
      filter: { project: null },
      by: 'day',
    });
    expect(byDay.result.breakdown.rows).toHaveLength(90);
    expect(byDay.ms).toBeLessThan(LIMIT_MS.list);
  });

  it('opens the long page', async () => {
    const long = await timed<{ state: string }>('pages.load', {
      id: seeded.longPageId,
    });
    expect(long.result.state.length).toBeGreaterThan(0);
    expect(long.ms).toBeLessThan(LIMIT_MS.longPage);
  });

  it('searches pages and tasks by word, a page of hits at a time', async () => {
    const limit = 20;
    const pages = await timed<{ id: string }[]>('pages.search', {
      query: 'room',
      limit,
    });
    expect(pages.result).toHaveLength(limit);
    expect(pages.ms).toBeLessThan(LIMIT_MS.search);
    const tasks = await timed<{ id: string }[]>('tasks.search', {
      query: 'fix',
      limit,
    });
    expect(tasks.result).toHaveLength(limit);
    expect(tasks.ms).toBeLessThan(LIMIT_MS.search);
  });

  it('searches inside words and with a typo, once the index words are read', async () => {
    const limit = 20;
    // The first search starts reading the index's words in the background.
    await app.call('pages.search', { query: 'oom', limit });
    await vi.waitFor(
      async () => {
        const found = answer<unknown[]>(
          await app.call('pages.search', { query: 'oom', limit }),
        );
        expect(found).toHaveLength(limit);
      },
      { timeout: 10_000, interval: 50 },
    );
    for (const query of ['oom', 'rooom']) {
      const pages = await timed<{ id: string }[]>('pages.search', {
        query,
        limit,
      });
      expect(pages.result).toHaveLength(limit);
      expect(pages.ms).toBeLessThan(LIMIT_MS.search);
    }
    // Every task title has `fix the … step`: `s` and `tep` (inside `step`)
    // find all of them, and `lanturn` (for `lantern`) waits on the words.
    await vi.waitFor(
      async () => {
        const found = answer<unknown[]>(
          await app.call('tasks.search', { query: 'lanturn', limit }),
        );
        expect(found).toHaveLength(limit);
      },
      { timeout: 10_000, interval: 50 },
    );
    for (const query of ['s', 'tep', 'lanturn']) {
      const tasks = await timed<{ id: string }[]>('tasks.search', {
        query,
        limit,
      });
      expect(tasks.result).toHaveLength(limit);
      expect(tasks.ms).toBeLessThan(LIMIT_MS.search);
    }
  });

  it('answers a keystroke in the search palette in time', async () => {
    // What the palette asks for on each keystroke, all at once (#891), as
    // `searchHost` in the app's `palette-sources.ts` does.
    const keystroke = (query: string) =>
      Promise.all(
        (
          [
            ['tasks.search', { query, limit: 5 }],
            ['pages.search', { query, limit: 20 }],
            ['conversations.search', { query, limit: 5 }],
            ['runs.search', { query, limit: 5 }],
            ['mail.search', { query, limit: 5 }],
            ['browserHistory.suggest', { query, limit: 5 }],
          ] as const
        ).map(async ([method, params]) =>
          answer<unknown[]>(await app.call(method, params)),
        ),
      );
    // A typo waits on the index's words, read in the background.
    await vi.waitFor(
      async () => {
        const [, pages] = await keystroke('harbuor');
        expect(pages).not.toEqual([]);
      },
      { timeout: 10_000, interval: 50 },
    );
    for (const query of ['harbour', 'harbuor']) {
      const ms = await typicalMsAsync(async () => {
        const [, pages, , , mail] = await keystroke(query);
        expect(pages?.length).toBeGreaterThan(0);
        // Mail finds whole words only, not one with a typo.
        if (query === 'harbour') expect(mail?.length).toBeGreaterThan(0);
      }, TIMES);
      expect(ms).toBeLessThan(LIMIT_MS.keystroke);
    }
  });

  it('searches by meaning, a page of hits at a time', async () => {
    const limit = 10;
    const meaning = await timed<{ hits: unknown[]; state: string }>(
      'search.meaning',
      { query: 'notes on the room and what to try next', limit },
    );
    expect(meaning.result.state).toBe('ready');
    expect(meaning.result.hits).toHaveLength(limit);
    expect(meaning.ms).toBeLessThan(LIMIT_MS.meaning);
  });

  it('opens the long run at its newest page of events', async () => {
    const runs = answer<AgentRun[]>(await app.call('runs.list'));
    const long = runs.find((run) => run.title === SEEDED.longRun);
    expect(long).toBeDefined();
    const opened = await timed<{ events: unknown[]; more: boolean }>(
      'runs.get',
      { id: long?.id, before: LATEST_RUN_EVENTS },
    );
    expect(opened.result.events).toHaveLength(MAX_RUN_EVENTS_PAGE);
    expect(opened.result.more).toBe(true);
    expect(opened.ms).toBeLessThan(LIMIT_MS.runEvents);
    const attention = await timed<unknown[]>('runs.attention', {
      since: new Date(0).toISOString(),
    });
    expect(attention.result.length).toBeLessThanOrEqual(MAX_ATTENTION_RUNS);
    expect(attention.ms).toBeLessThan(LIMIT_MS.runEvents);
  });

  it('finds a file by name in the big folder once it is listed', async () => {
    const projectId = seeded.filesProjectId;
    const top = answer<{ entries: unknown[] }>(
      await app.call('projectFiles.list', {
        projectId,
        path: seeded.folders[0],
      }),
    );
    expect(top.entries.length).toBeLessThanOrEqual(MAX_FOLDER_ENTRIES);
    // The first search lists the folder; the ones after use that listing.
    const name = seeded.folderFileNames[2] ?? '';
    answer(await app.call('projectFiles.search', { projectId, query: name }));
    const exact = await timed<{ files: { path: string }[] }>(
      'projectFiles.search',
      { projectId, query: name },
    );
    expect(exact.result.files.map((file) => file.path)).toContainEqual(
      expect.stringContaining(name),
    );
    expect(exact.ms).toBeLessThan(LIMIT_MS.findFile);
    const broad = await timed<{ files: unknown[]; truncated: boolean }>(
      'projectFiles.search',
      { projectId, query: 'ts' },
    );
    expect(broad.result.files).toHaveLength(MAX_FILE_RESULTS);
    expect(broad.result.truncated).toBe(true);
    expect(broad.ms).toBeLessThan(LIMIT_MS.findFile);
  });

  it('searches inside files while the big folder is first read', async () => {
    const projectId = seeded.filesProjectId;
    await readAtLeast(projectId, READ_FIRST);
    const word = await timed<TextSearch>('projectFiles.searchText', {
      projectId,
      query: 'lantern',
    });
    expect(word.result.hits.length).toBeGreaterThan(0);
    expect(word.result.hits.length).toBeLessThanOrEqual(MAX_FILE_RESULTS);
    expect(word.bytes).toBeLessThan(MAX_FILE_RESULTS * ROW_BYTES);
    expect(word.ms).toBeLessThan(LIMIT_MS.searchText);
    // The code name only one file holds, from a file already read.
    const at = Number(
      /-(\d+)\.\w+$/.exec(word.result.hits[0]?.path ?? '')?.[1],
    );
    expect(Number.isInteger(at)).toBe(true);
    const name = codeNameAt(at);
    const exact = await timed<TextSearch>('projectFiles.searchText', {
      projectId,
      query: name,
    });
    expect(exact.result.hits.map((hit) => hit.text)).toEqual([
      expect.stringContaining(name),
    ]);
    expect(exact.ms).toBeLessThan(LIMIT_MS.searchText);
  }, 30_000);

  it('tells other windows of a task change in a small event', async () => {
    const event = 'tasks.changed';
    const tasks = answer<Task[]>(await app.call('tasks.list'));
    // A task from the middle of To do, moved to its top: the move writes
    // and sends that one task, not the column (#764).
    // Each change is undone by the one three steps on, so every timed
    // round renames, moves and sets the priority of the same task again.
    const todo = tasks.filter((each) => each.status === 'todo');
    const index = Math.floor(todo.length / 2);
    const { id } = todo[index]!;
    const changes = await typicalChanges([
      ['tasks.rename', { id, title: 'Renamed in the speed check' }],
      ['tasks.move', { id, status: 'todo', index: 0 }],
      ['tasks.setFields', { id, priority: 'high' }],
      ['tasks.rename', { id, title: 'Renamed back in the speed check' }],
      ['tasks.move', { id, status: 'todo', index }],
      ['tasks.setFields', { id, priority: 'low' }],
    ]);
    for (const change of changes) expectSmallChange(change, event);
  });

  it('tells other windows of a page change in a small event', async () => {
    const event = 'pages.changed';
    // A page of the tree, not a row of the big database.
    const all = answer<Page[]>(await app.call('pages.list'));
    const big = all.find((each) => each.title === BIG_DATABASE)?.id;
    const pages = all.filter((each) => each.parentId !== big);
    const { id, parentId, projectId } = pages[Math.floor(pages.length / 2)]!;
    // Its place among its siblings, to move it back to. At the top level,
    // only the pages of its own project are its siblings.
    const index = all
      .filter(
        (each) =>
          each.parentId === parentId &&
          (parentId !== null || each.projectId === projectId),
      )
      .findIndex((each) => each.id === id);
    const changes = await typicalChanges([
      ['pages.rename', { id, title: 'Renamed in the speed check' }],
      ['pages.move', { id, parentId: null, index: 0 }],
      ['pages.rename', { id, title: 'Renamed back in the speed check' }],
      ['pages.move', { id, parentId, index, projectId }],
    ]);
    for (const change of changes) expectSmallChange(change, event);
  });

  it(
    'adds 5,000 database rows in under a second',
    ({ onTestFinished }) => {
      const rows = Array.from({ length: 5_000 }, (_, i) => ({
        title: `Item ${i + 1}`,
        values: {},
        blocks: [],
      }));
      // addRows is a store call. Give each round a fresh file so it starts
      // with the same tree and pays for the commit and the change listeners.
      const rounds = Array.from({ length: CHANGE_TIMES + 1 }, (_, round) => {
        const opened = openDatabase(join(root, `rows-${round}.sqlite`));
        onTestFinished(() => opened.close());
        const { pages, databases } = openWorkspace(opened.db, {});
        const { id } = pages.create(null, 'Items');
        pages.setDatabase(id, true);
        return { databases, id };
      });
      const ms = typicalMs(() => {
        const { databases, id } = rounds.shift()!;
        expect(databases.addRows(id, rows, undefined)).toHaveLength(5_000);
      }, CHANGE_TIMES);
      expect(ms).toBeLessThan(LIMIT_MS.addRows);
    },
    BULK_TIMEOUT_MS,
  );

  it('reads a big database and filters, sorts and searches it', async () => {
    const pages = answer<Page[]>(await app.call('pages.list'));
    const id = pages.find((page) => page.title === BIG_DATABASE)?.id;
    const table = await timed<DatabaseTable>('databases.table', { id });
    expect(table.result.rows).toHaveLength(SIZES.databaseRows);
    expect(table.result.properties).toHaveLength(SIZES.databaseProperties);
    expect(table.bytes / SIZES.databaseRows).toBeLessThan(DATABASE_ROW_BYTES);
    expect(table.ms).toBeLessThan(LIMIT_MS.list);
    const [text, number, select, , status, date] = table.result.properties;
    const query: DatabaseQuery = {
      filter: {
        join: 'or',
        items: [
          { property: number!.id, operator: 'greater_than', value: 500 },
          {
            join: 'and',
            conditions: [
              { property: text!.id, operator: 'contains', value: 'notes' },
              { property: date!.id, operator: 'is_within', value: 'past_year' },
            ],
          },
        ],
      },
      sorts: [
        { property: status!.id, direction: 'ascending' },
        { property: select!.id, direction: 'descending' },
        { property: 'title', direction: 'ascending' },
      ],
      search: 'example',
    };
    const found = queryRows(table.result, query);
    expect(found.length).toBeGreaterThan(0);
    expect(found.length).toBeLessThan(SIZES.databaseRows);
  });

  it('tells other windows of a database row change, and sends that row alone', async () => {
    const pages = answer<Page[]>(await app.call('pages.list'));
    const databaseId = pages.find((page) => page.title === BIG_DATABASE)?.id;
    const { properties, rows } = answer<DatabaseTable>(
      await app.call('databases.table', { id: databaseId }),
    );
    const row = rows[Math.floor(rows.length / 2)]!;
    const params = {
      rowId: row.id,
      propertyId: properties[1]!.id,
      value: 4_242,
    };
    // Two values in turn, so every timed round changes the row.
    const [, change] = await typicalChanges([
      ['databases.setValue', { ...params, value: 4_241 }],
      ['databases.setValue', params],
    ]);
    expect(change?.events).toContain('databases.changed');
    const heard = other.events.findLast(
      (event) => event.event === 'databases.changed',
    );
    // The row, then the rows whose rollup reads it: the seed links each
    // row to the next three (#1140), so at most three more.
    const named = heard?.data as { databaseId: string; rows: string[] };
    expect(named.databaseId).toBe(databaseId);
    expect(named.rows[0]).toBe(row.id);
    expect(named.rows.length).toBeLessThanOrEqual(4);
    expect(change?.eventBytes).toBeLessThan(CHANGE_BYTES);
    // The answer is the row with its database's properties (#933): one
    // row's worth, however many rows the database has.
    expect(change?.answerBytes).toBeLessThan(ROW_ANSWER_BYTES);
    expect(change?.ms).toBeLessThan(LIMIT_MS.change);
    const again = await timed<DatabaseRow[]>('databases.rows', {
      databaseId,
      ids: [row.id],
    });
    expect(again.result.map((each) => each.values[params.propertyId])).toEqual([
      4_242,
    ]);
    expect(again.bytes).toBeLessThan(CHANGE_BYTES);
    expect(again.ms).toBeLessThan(LIMIT_MS.change);
  });

  it(
    'sets a value on many database rows in one call and names only those',
    async () => {
      const pages = answer<Page[]>(await app.call('pages.list'));
      const databaseId = pages.find((page) => page.title === BIG_DATABASE)?.id;
      const { properties, rows } = answer<DatabaseTable>(
        await app.call('databases.table', { id: databaseId }),
      );
      const rowIds = rows.slice(0, BULK_ROWS).map((row) => row.id);
      const propertyId = properties[1]!.id;
      // Out of the seeded numbers' range, so every row changes but the
      // tenth that hold it already, which the event leaves out. Each round
      // first sets every row to another value, so it does the same work.
      const params = { databaseId, rowIds, propertyId, value: 4_243 };
      const held = BULK_ROWS / 10;
      const changes = await typicalChanges([
        ['databases.setMany', { ...params, value: 4_244 }],
        ['databases.setMany', { ...params, rowIds: rowIds.slice(0, held) }],
        ['databases.setMany', params],
      ]);
      const change = changes.at(-1)!;
      const heard = other.events.findLast(
        (event) => event.event === 'databases.changed',
      );
      // The changed rows, then the few before them whose rollup reads them.
      const named = heard?.data as { databaseId: string; rows: string[] };
      const changed = rowIds.slice(held);
      expect(named.databaseId).toBe(databaseId);
      expect(named.rows.slice(0, changed.length)).toEqual(changed);
      expect(named.rows.length).toBeLessThanOrEqual(changed.length + 3);
      // One event for the whole change, naming the rows, never their values.
      expect(
        change.events.filter((e) => e === 'databases.changed'),
      ).toHaveLength(1);
      expect(change.eventBytes / BULK_ROWS).toBeLessThan(BULK_ROW_BYTES);
      expect(change.answerBytes / BULK_ROWS).toBeLessThan(BULK_ROW_BYTES);
      for (const [at, each] of changes.entries())
        expect
          .soft(each.ms, `databases.setMany step ${at + 1}`)
          .toBeLessThan(LIMIT_MS.bulkChange);
      const again = await timed<DatabaseRow[]>('databases.rows', {
        databaseId,
        ids: rowIds,
      });
      expect(
        new Set(again.result.map((row) => row.values[propertyId])),
      ).toEqual(new Set([4_243]));
      expect(again.bytes / BULK_ROWS).toBeLessThan(DATABASE_ROW_BYTES);
      expect(again.ms).toBeLessThan(LIMIT_MS.list);
    },
    BULK_TIMEOUT_MS,
  );

  it(
    'moves many database rows to the trash and back in one call each',
    async () => {
      const pages = answer<Page[]>(await app.call('pages.list'));
      const databaseId = pages.find((page) => page.title === BIG_DATABASE)?.id;
      const { rows } = answer<DatabaseTable>(
        await app.call('databases.table', { id: databaseId }),
      );
      const ids = rows.slice(-BULK_ROWS).map((row) => row.id);
      const [gone, back] = await typicalChanges([
        ['databases.trashRows', { databaseId, ids }],
        ['databases.restoreRows', { databaseId, ids }],
      ]);
      expect(gone?.result).toEqual({ deleted: ids });
      expect(back?.result).toEqual({ restored: ids });
      const { rows: after } = answer<DatabaseTable>(
        await app.call('databases.table', { id: databaseId }),
      );
      expect(after).toHaveLength(rows.length);
      expect(gone?.ms).toBeLessThan(LIMIT_MS.bulkChange);
      expect(back?.ms).toBeLessThan(LIMIT_MS.bulkChange);
    },
    BULK_TIMEOUT_MS,
  );

  it('lists a page’s backlinks and the pages that mention it, in time', async () => {
    // Every seeded page ends a paragraph with “what to try next”, so the
    // mentions of this title fill the list from the most candidates.
    const page = answer<Page>(
      await app.call('pages.create', { parentId: null, title: 'Try next' }),
    );
    const mentions = await timed<RpcResult<'backlinks.mentions'>>(
      'backlinks.mentions',
      { id: page.id },
    );
    expect(mentions.result.pages).toHaveLength(MAX_MENTION_PAGES);
    expect(mentions.ms).toBeLessThan(LIMIT_MS.search);
    const [linked] = answer<{ id: string }[]>(
      await app.call('pages.search', { query: 'room', limit: 1 }),
    );
    const backlinks = await timed<RpcResult<'backlinks.list'>>(
      'backlinks.list',
      { id: linked?.id },
    );
    expect(backlinks.ms).toBeLessThan(LIMIT_MS.search);
    answer(await app.call('pages.delete', { id: page.id }));
  });
});
