// The benchmark's look at search inside files (epic #698). The host starts
// reading the text of the linked folders 10 s after it starts, once the app
// is open, so the tours measure every other budget while that first read
// runs in the background.
// After them it reports how long the read of the largest folder took, times
// searches inside its files against their budget and reports the index's
// size on disk.
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { clearTimeout, setTimeout } from 'node:timers';
import { BUDGETS } from './report.mjs';
import { REPEATS, step, times } from './steps.mjs';

/**
 * How often the read's progress is asked for. Each ask is a search to the
 * host, so like a user searching now and then it has the host check the
 * folders again once their last check is 30 s old.
 */
const POLL_MS = 2000;
/** Asks for the progress that may fail in a row before the watch gives up. */
const POLL_FAILURES = 3;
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

/** A promise with its `resolve` and `reject`. */
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  // A failure is reported where it is awaited.
  promise.catch(() => {});
  return { promise, resolve, reject };
}

/**
 * Follows the first read of the project's linked folders from `startedAt`
 * (just before the app opened). `largest` resolves with the seconds the
 * largest folder took, `all` once every folder is read; both reject when a
 * folder fails or the host stops answering. `progress` is the largest
 * folder's last state.
 */
export function watchFirstRead(agent, seeded, startedAt) {
  const [largest] = seeded.folders;
  const largestRead = deferred();
  const allRead = deferred();
  let stopped = false;
  let progress;
  const poll = async () => {
    let failures = 0;
    while (!stopped) {
      let states;
      try {
        states = await statesOf(agent, seeded.filesProjectId);
        failures = 0;
      } catch (error) {
        if (++failures >= POLL_FAILURES) throw error;
      }
      if (states) {
        const failed = states.find((folder) => folder.state === 'failed');
        if (failed) throw new Error(`${failed.folder}: ${failed.message}`);
        progress = states.find((folder) => folder.folder === largest);
        if (!progress) throw new Error(`${largest} is not being read`);
        if (progress.state === 'ready')
          largestRead.resolve((Date.now() - startedAt) / 1000);
        if (states.every((folder) => folder.state === 'ready')) return;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    throw new Error('the watch stopped');
  };
  poll().then(allRead.resolve, (error) => {
    // Rejecting a promise already resolved changes nothing.
    largestRead.reject(error);
    allRead.reject(error);
  });
  return {
    all: allRead.promise,
    largest: largestRead.promise,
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
    for (const id of [
      'files.searchText',
      'files.searchWord',
      'files.indexSize',
    ])
      report.skip(id, id, 'the first read did not finish');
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
