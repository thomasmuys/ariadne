// The benchmark's look at search inside files (epic #698). The host starts
// reading the text of the linked folders as the app opens, so the tours
// measure every other budget while that first read runs in the background.
// After them it reports how long the read of the largest folder took, times
// searches inside its files against their budget and reports the index's
// size on disk.
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { clearTimeout, setTimeout } from 'node:timers';
import { BUDGETS } from './report.mjs';
import { REPEATS, step, times } from './steps.mjs';

/** How often the read's progress is asked for. */
const POLL_MS = 1000;
/** Longest wait for the first read once the tours are done. */
const FIRST_READ_MS = 30 * 60_000;
/** A word in many of the seeded files: a search that fills a page of hits. */
const COMMON_WORD = 'lantern';

/** The linked folders' states, without searching (the query is too short). */
async function statesOf(agent, projectId) {
  const { folders } = await agent.call('projectFiles.searchText', {
    projectId,
    query: 'x',
  });
  return folders;
}

/**
 * Follows the first read of the project's linked folders from `startedAt`
 * (just before the app opened). `largest` resolves with the seconds the
 * largest folder took, `all` once every folder is read; both reject when a
 * folder fails. `progress` is the largest folder's last state.
 */
export function watchFirstRead(agent, seeded, startedAt) {
  const [largest] = seeded.folders;
  let stopped = false;
  let progress;
  let largestAt;
  const all = (async () => {
    while (!stopped) {
      const states = await statesOf(agent, seeded.filesProjectId);
      const failed = states.find((folder) => folder.state === 'failed');
      if (failed) throw new Error(`${failed.folder}: ${failed.message}`);
      progress = states.find((folder) => folder.folder === largest);
      if (progress?.state === 'ready')
        largestAt ??= (Date.now() - startedAt) / 1000;
      if (states.every((folder) => folder.state === 'ready')) return;
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    throw new Error('stopped');
  })();
  const largestRead = (async () => {
    while (largestAt === undefined) {
      await Promise.race([
        all,
        new Promise((resolve) => setTimeout(resolve, POLL_MS)),
      ]);
    }
    return largestAt;
  })();
  // A failure is reported where it is awaited.
  all.catch(() => {});
  largestRead.catch(() => {});
  return {
    all,
    largest: largestRead,
    get progress() {
      return progress;
    },
    stop: () => (stopped = true),
  };
}

/** `promise`, or a failure once it takes over `ms`. */
async function within(promise, ms, what) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${what} took over ${ms / 1000} s`)),
      ms,
    );
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Bytes of every file in `folder`, or 0 when it is missing. */
function folderBytes(folder) {
  if (!fs.existsSync(folder)) return 0;
  return fs
    .readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .reduce(
      (sum, entry) => sum + fs.statSync(path.join(folder, entry.name)).size,
      0,
    );
}

/** One search inside files, timed from the call to its answer, in ms. */
async function searchTime(agent, projectId, query) {
  const started = performance.now();
  const { hits } = await agent.call('projectFiles.searchText', {
    projectId,
    query,
  });
  const ms = performance.now() - started;
  if (hits.length === 0) throw new Error(`nothing found for ${query}`);
  return ms;
}

/**
 * Reports the first read (`watch` from `watchFirstRead`), then times
 * searches inside the largest folder's files and reports the index size.
 */
export async function folderSearch({ report, agent, dataDir }, seeded, watch) {
  const count = seeded.sizes.folderFiles[0];
  const atToursEnd = watch.progress;
  if (atToursEnd && atToursEnd.state === 'reading' && atToursEnd.total > 0) {
    report.note(
      'files.readAtToursEnd',
      `share of the ${count} files read when the tours ended`,
      (atToursEnd.read / atToursEnd.total) * 100,
      '%',
    );
  }
  let read = false;
  await step(report, 'files.firstRead', 'first read', async () => {
    const seconds = await within(
      watch.largest,
      FIRST_READ_MS,
      'the first read',
    );
    report.note(
      'files.firstRead',
      `first read of the text in ${count} files, in the background`,
      seconds,
      's',
    );
    read = true;
  });
  if (!read) {
    watch.stop();
    report.skip('files.searchText', 'search inside files', 'not read');
    return;
  }
  const projectId = seeded.filesProjectId;
  await step(report, 'files.searchText', 'search inside files', async () => {
    const names = seeded.folderCodeNames;
    const samples = await times(REPEATS, (at) =>
      searchTime(agent, projectId, names[at % names.length]),
    );
    report.time(
      'files.searchText',
      `search inside ${count} files for a code name: first hits`,
      samples,
      BUDGETS.searchText,
    );
  });
  await step(report, 'files.searchWord', 'search inside files', async () => {
    const samples = await times(REPEATS, () =>
      searchTime(agent, projectId, COMMON_WORD),
    );
    report.time(
      'files.searchWord',
      `search inside ${count} files for a common word: first hits`,
      samples,
      BUDGETS.searchText,
    );
  });
  await step(report, 'files.indexSize', 'size of the index', async () => {
    await within(watch.all, FIRST_READ_MS, 'reading every linked folder');
    const files = seeded.sizes.folderFiles.reduce((sum, each) => sum + each);
    report.note(
      'files.indexSize',
      `index of the text in ${files} linked files, on disk`,
      folderBytes(path.join(dataDir, 'folder-index')) / 1024 ** 2,
      'MB',
    );
  });
}
