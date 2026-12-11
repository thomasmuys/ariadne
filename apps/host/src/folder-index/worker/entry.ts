import { readdirSync } from 'node:fs';
import { constants, setPriority } from 'node:os';
import { FolderIndexes } from './indexes.ts';
import type { FromWorker, ToWorker, WorkerSettings } from './protocol.ts';

/*
 * The folder index's worker process: it reads linked folders and keeps
 * their indexes, so the host never waits on the disk or on SQLite for it.
 * It runs at a lower priority than the host and the app, so a first read
 * of a large folder takes only the time they leave. It answers the host's
 * messages in `protocol.ts` and ends with the host.
 */

/**
 * Lowers this process's priority. On Linux a priority belongs to each
 * thread, so every thread running now gets it; threads started later
 * take it from the one that starts them.
 */
function lowerPriority(): void {
  const priority = constants.priority.PRIORITY_BELOW_NORMAL;
  try {
    const threads =
      process.platform === 'linux'
        ? readdirSync('/proc/self/task').map(Number)
        : [0];
    for (const thread of threads) setPriority(thread, priority);
  } catch (error) {
    console.error('[folder-index] could not lower its priority', error);
  }
}

lowerPriority();
// Started as Node from Electron's runtime: not for the programs it starts (Git).
delete process.env.ELECTRON_RUN_AS_NODE;

const [settings] = process.argv.slice(2);
if (!settings || !process.send)
  throw new Error('The folder index runs as a process the host starts.');
const indexes = new FolderIndexes(JSON.parse(settings) as WorkerSettings);

/** Sends an answer, then runs `after`; a host that is gone waits for nothing. */
function send(message: FromWorker, after?: () => void): void {
  if (process.connected)
    process.send?.(message, undefined, {}, () => after?.());
  else after?.();
}

async function handle(message: ToWorker): Promise<void> {
  switch (message.type) {
    case 'folders':
      await indexes.track(
        message.folders,
        new Map(Object.entries(message.rules)),
      );
      return;
    case 'search':
      send({
        type: 'found',
        id: message.id,
        result: await indexes.search(message.folders, message.query),
      });
      return;
    case 'status':
      send({
        type: 'status',
        id: message.id,
        folders: await indexes.status(message.folders),
      });
      return;
    case 'readAgain':
      await indexes.readAgain(message.folder);
      send({ type: 'done', id: message.id });
      return;
    case 'settled':
      await indexes.settled();
      send({ type: 'done', id: message.id });
      return;
    case 'close':
      await indexes.close();
      // Ends once the answer is out: see 'disconnect' below.
      send({ type: 'done', id: message.id }, () => {
        if (process.connected) process.disconnect();
      });
  }
}

process.on('message', (message: ToWorker) => {
  handle(message).catch((error: unknown) => {
    console.error('[folder-index] a request failed', error);
    // The host waits for an answer.
    if (message.type !== 'folders')
      send({
        type: 'failed',
        id: message.id,
        message: error instanceof Error ? error.message : String(error),
      });
  });
});

// A host that ended or was killed takes its worker along.
process.on('disconnect', () => {
  void indexes.close().finally(() => process.exit(0));
});
