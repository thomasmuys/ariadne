import { parentPort, workerData, type MessagePort } from 'node:worker_threads';
import { FolderIndexes } from './indexes.ts';
import type { FromWorker, ToWorker, WorkerSettings } from './protocol.ts';

/*
 * The folder index's worker thread: it reads linked folders and keeps
 * their indexes, so the host's own thread never waits on the disk or on
 * SQLite for it. It answers the host's messages in `protocol.ts`.
 */

function portOf(): MessagePort {
  if (!parentPort) throw new Error('The folder index runs as a worker thread.');
  return parentPort;
}

const port = portOf();
const indexes = new FolderIndexes(workerData as WorkerSettings);

const send = (message: FromWorker) => port.postMessage(message);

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
      send({ type: 'done', id: message.id });
      port.close();
  }
}

port.on('message', (message: ToWorker) => {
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
