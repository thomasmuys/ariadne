import { createHash } from 'node:crypto';
import { parentPort, workerData } from 'node:worker_threads';
import { jobFailure, workerMessageSchema } from './background-contract.ts';
import type { JobResult } from './background-contract.ts';
import { runNativeProbe } from './infrastructure/native-probe.ts';
import { SqliteStore } from './infrastructure/sqlite-store.ts';
import { createLocalNoteOperations } from './infrastructure/note-composition.ts';
import { createLocalResourceOperations } from './infrastructure/resource-composition.ts';
import { createLocalWorkspaceOperations } from './infrastructure/workspace-composition.ts';
import { createLocalGroupedOperations } from './infrastructure/grouped-composition.ts';
import {
  ApplicationAuthorizationError,
  createApplicationService,
  localOwner,
  localOwnerAuthorization,
} from './application.ts';

const configuration: unknown = workerData;
const store =
  typeof configuration === 'object' &&
  configuration !== null &&
  'databasePath' in configuration &&
  typeof configuration.databasePath === 'string'
    ? new SqliteStore(configuration.databasePath)
    : undefined;
const notes = store
  ? createLocalNoteOperations(store, localOwner, localOwnerAuthorization)
  : undefined;
const resources =
  store &&
  typeof configuration === 'object' &&
  configuration !== null &&
  'resourcesRoot' in configuration &&
  typeof configuration.resourcesRoot === 'string'
    ? createLocalResourceOperations(
        store,
        configuration.resourcesRoot,
        localOwner,
        localOwnerAuthorization,
      )
    : undefined;
const workspace = store
  ? createLocalWorkspaceOperations(store, localOwner, localOwnerAuthorization)
  : undefined;
const groups = store
  ? createLocalGroupedOperations(store, localOwner, localOwnerAuthorization)
  : undefined;
const application = notes
  ? createApplicationService(localOwner, localOwnerAuthorization, {
      notes,
      ...(groups ? { groups } : {}),
      ...workspace,
      ...(resources ? { resources } : {}),
    })
  : undefined;
const port = parentPort;
if (!port) throw new Error('The service must run in its owned worker');
port.on('message', (input: unknown) => {
  const parsed = workerMessageSchema.safeParse(input);
  if (!parsed.success) {
    store?.close();
    port.close();
    return;
  }
  const message = parsed.data;
  if (message.kind === 'shutdown') {
    store?.close();
    port.close();
    return;
  }
  const flag = new Int32Array(message.cancellation);
  let result: JobResult;
  try {
    if (Atomics.load(flag, 0)) result = jobFailure('cancelled');
    else if (message.job.kind === 'storage-status') {
      if (!store) throw new Error('The primary store is not configured');
      result = { ok: true, value: store.status() };
    } else if (message.job.kind === 'note-command') {
      if (!application?.notes)
        throw new Error('The note store is not configured');
      result = {
        ok: true,
        value: application.notes.execute(message.job.command),
      };
    } else if (message.job.kind === 'grouped-command') {
      if (!application?.groups)
        throw new Error('The workspace is not configured');
      result = { ok: true, value: application.groups.execute(message.job.command) };
    } else if (message.job.kind === 'note-read') {
      if (!application?.notes)
        throw new Error('The note store is not configured');
      result = { ok: true, value: application.notes.read(message.job.itemId) };
    } else if (message.job.kind === 'note-list') {
      if (!application?.notes)
        throw new Error('The note store is not configured');
      result = { ok: true, value: application.notes.list() };
    } else if (message.job.kind === 'note-notifications') {
      if (!application?.notes)
        throw new Error('The note store is not configured');
      result = {
        ok: true,
        value: application.notes.notifications(message.job.after),
      };
    } else if (message.job.kind === 'container-command') {
      if (!application?.containers)
        throw new Error('The workspace is not configured');
      result = {
        ok: true,
        value: application.containers.execute(message.job.command),
      };
    } else if (message.job.kind === 'container-read') {
      if (!application?.containers)
        throw new Error('The workspace is not configured');
      result = {
        ok: true,
        value: application.containers.read(message.job.itemId),
      };
    } else if (message.job.kind === 'container-list') {
      if (!application?.containers)
        throw new Error('The workspace is not configured');
      result = { ok: true, value: application.containers.list() };
    } else if (message.job.kind === 'membership-command') {
      if (!application?.memberships)
        throw new Error('The workspace is not configured');
      result = {
        ok: true,
        value: application.memberships.execute(message.job.command),
      };
    } else if (message.job.kind === 'membership-read') {
      if (!application?.memberships)
        throw new Error('The workspace is not configured');
      result = {
        ok: true,
        value: application.memberships.read(
          message.job.containerId,
          message.job.memberId,
        ),
      };
    } else if (message.job.kind === 'membership-list') {
      if (!application?.memberships)
        throw new Error('The workspace is not configured');
      result = {
        ok: true,
        value: application.memberships.list(message.job.containerId),
      };
    } else if (message.job.kind === 'resource-import') {
      if (!application?.resources)
        throw new Error('The resource store is not configured');
      result = {
        ok: true,
        value: application.resources.importManaged(message.job.command),
      };
    } else if (message.job.kind === 'resource-read') {
      if (!application?.resources)
        throw new Error('The resource store is not configured');
      result = {
        ok: true,
        value: application.resources.read(message.job.resourceId),
      };
    } else if (message.job.kind === 'resource-resolve') {
      if (!application?.resources)
        throw new Error('The resource store is not configured');
      result = {
        ok: true,
        value: application.resources.resolve(message.job.resourceId),
      };
    } else if (message.job.kind === 'resource-notifications') {
      if (!application?.resources)
        throw new Error('The resource store is not configured');
      result = {
        ok: true,
        value: application.resources.notifications(message.job.after),
      };
    } else if (message.job.kind === 'native-probe') {
      // Native transactions finish and close their connection before cancellation
      // can take effect. Never report a completed write as cancelled.
      result = { ok: true, value: runNativeProbe(message.job.options) };
    } else {
      let digest = message.job.text;
      for (let index = 0; index < message.job.rounds; index++) {
        if (Atomics.load(flag, 0)) break;
        digest = createHash('sha256').update(digest).digest('hex');
      }
      result = Atomics.load(flag, 0)
        ? jobFailure('cancelled')
        : { ok: true, value: digest };
    }
  } catch (error) {
    result = jobFailure(
      error instanceof ApplicationAuthorizationError
        ? 'forbidden'
        : 'operation-failed',
    );
  }
  port.postMessage({ id: message.id, result });
});
