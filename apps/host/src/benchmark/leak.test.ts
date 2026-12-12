// Host leak check (#1087): the same round of what windows do all day,
// many times, with garbage collected between rounds. A cache may fill in
// the first rounds; memory that keeps growing every round after them is a
// leak, and fails here before it makes a long-running host heavy.
import type { AgentRun, Page, Task } from '@ariadne/contracts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getHeapSpaceStatistics, setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import * as Y from 'yjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDatabase } from '../db/index.ts';
import { startHost, type RunningHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { createHostToken } from '../token.ts';
import { openWorkspace } from '../workspace.ts';
import { steadyGrowth } from './growth.ts';
import { seedWorkspace, type SeededWorkspace } from './seed.ts';
import { LARGE_WORKSPACE, SEEDED, type WorkspaceSizes } from './sizes.ts';

/** Small: the check repeats work, it does not time big lists. */
const SIZES: WorkspaceSizes = {
  ...LARGE_WORKSPACE,
  pages: 300,
  longPageParagraphs: 500,
  pageLinks: 50,
  trashedPages: 10,
  images: 10,
  imagesPerPage: 10,
  files: 5,
  largeFiles: 0,
  tasks: 300,
  projects: 3,
  sprints: 5,
  runs: 20,
  longRunEvents: 500,
  conversations: 10,
  folderFiles: [],
  calendarEvents: 100,
  mails: 50,
  usageEntries: 1_000,
  databaseRows: 100,
};

/** Rounds left out while caches fill and code is compiled. */
const WARM_UP = 5;
/** Rounds measured after them. */
const ROUNDS = 30;
/**
 * Most heap a round may keep, in bytes. A round opens two windows' worth
 * of connections and lists everything, so a listener, socket or answer
 * kept per connection or call adds far more; the page edited each round
 * legitimately grows by a few hundred bytes.
 */
const MOST_BYTES_PER_ROUND = 16 * 1024;

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;

let root: string;
let seeded: SeededWorkspace;
let host: RunningHost;
let token: string;
let pageId: string;
let taskId: string;
let runId: string;

/** A Yjs update that adds a word to the page, as the editor sends it. */
function anEdit(round: number): string {
  const doc = new Y.Doc();
  doc.getXmlFragment('content').insert(0, [new Y.XmlText(`Round ${round}`)]);
  return Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
}

/**
 * The heap's spaces that hold objects. Compiled code and its type feedback
 * (`code_space`, `trusted_space`) keep growing for many rounds as V8
 * optimises hot calls, which is not a leak.
 */
const DATA_SPACES = new Set([
  'new_space',
  'old_space',
  'large_object_space',
  'new_large_object_space',
]);

/** Objects on the heap once garbage is collected and closes have run. */
async function heapAfterCollecting(): Promise<number> {
  for (let pass = 0; pass < 3; pass++) {
    await new Promise((resolve) => setImmediate(resolve));
    gc();
  }
  let used = 0;
  for (const space of getHeapSpaceStatistics())
    if (DATA_SPACES.has(space.space_name)) used += space.space_used_size;
  return used;
}

/**
 * One round: a window and another one connect, follow a page, list and
 * search, open the long page and the long run, change a task and a page,
 * then close.
 */
async function round(at: number) {
  const window = await connectClient(host.url, token);
  const other = await connectClient(host.url, token);
  const watch = await other.call('pages.watch', { ids: [pageId] });
  expect('result' in watch, 'pages.watch').toBe(true);
  for (const [method, params] of [
    ['pages.list', undefined],
    ['tasks.list', undefined],
    ['runs.list', {}],
    ['pages.search', { query: 'room', limit: 20 }],
    ['tasks.search', { query: 'room', limit: 20 }],
    ['pages.load', { id: seeded.longPageId }],
    ['runs.get', { id: runId }],
    ['tasks.rename', { id: taskId, title: `Renamed in round ${at}` }],
    ['pages.rename', { id: pageId, title: `Renamed in round ${at}` }],
    ['pages.update', { id: pageId, update: anEdit(at) }],
    ['health', undefined],
  ] as const) {
    const answer = await window.call(method, params);
    expect('result' in answer, method).toBe(true);
  }
  await other.call('health');
  await Promise.all(
    [window, other].map(
      ({ socket }) =>
        new Promise((resolve) => {
          socket.once('close', resolve);
          socket.close();
        }),
    ),
  );
}

/** Heap after each of `WARM_UP + ROUNDS` rounds. */
async function readings(leak?: () => void) {
  const heap: number[] = [];
  for (let at = 0; at < WARM_UP + ROUNDS; at++) {
    await round(at);
    leak?.();
    heap.push(await heapAfterCollecting());
  }
  return steadyGrowth(heap, WARM_UP);
}

const kb = (bytes: number) => `${Math.round(bytes / 1024)} KB`;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'leak-test-'));
  const databasePath = join(root, 'workspace.sqlite');
  const opened = openDatabase(databasePath);
  try {
    const workspace = openWorkspace(opened.db, {});
    seeded = seedWorkspace({ db: opened.db, workspace, sizes: SIZES });
    workspace.pages.flushHistory();
  } finally {
    opened.close();
  }
  token = createHostToken();
  host = await startHost({ token, databasePath, port: 0 });
  const client = await connectClient(host.url, token);
  const pages = result<Page[]>(await client.call('pages.list'));
  pageId = pages.find((page) => page.title === seeded.pageTitles[0])!.id;
  taskId = result<Task[]>(await client.call('tasks.list'))[0]!.id;
  runId = result<AgentRun[]>(await client.call('runs.list', {})).find(
    (run) => run.title === SEEDED.longRun,
  )!.id;
  client.socket.close();
}, 60_000);

afterAll(async () => {
  await host?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('host memory over many rounds of the same work', () => {
  it('keeps no memory per connection, call or change', async () => {
    const growth = await readings();
    expect(
      growth.perRound,
      `heap grew ${kb(growth.firstHalf)} then ${kb(growth.secondHalf)} per round (${kb(growth.total)} over ${ROUNDS} rounds)`,
    ).toBeLessThan(MOST_BYTES_PER_ROUND);
  }, 60_000);

  it('would catch a leak of twice its limit per round', async () => {
    // The check itself: a round that keeps twice the limit, as a listener
    // holding the answers it saw would, must fail it.
    const kept: number[][] = [];
    // Eight bytes a number.
    const length = (2 * MOST_BYTES_PER_ROUND) / 8;
    const growth = await readings(() =>
      kept.push(Array.from({ length }, (_, at) => at + kept.length)),
    );
    expect(growth.perRound).toBeGreaterThan(MOST_BYTES_PER_ROUND);
    expect(kept).toHaveLength(WARM_UP + ROUNDS);
  }, 60_000);
});
