import type { RpcMethodName } from '@ariadne/contracts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { Backups } from './backups.ts';

/** How soon after start the host checks for today's backup. */
const FIRST_CHECK_MS = 60_000;
/** How often it checks again, so a laptop that sleeps overnight still backs up. */
const CHECK_EVERY_MS = 60 * 60_000;

/** Daily backups of the workspace to a folder, and restoring one. */
export function backupFeature({
  db,
  tracker,
  clients,
  restart,
  workspace,
}: HostContext): HostFeature<Extract<RpcMethodName, `backups.${string}`>> & {
  backups: Backups;
} {
  const backups = new Backups({
    db,
    busy: () => tracker.active,
    placeSharedFolder: (path, name, taken) =>
      workspace.sharedFolders.restorePlace(path, name, taken),
    onChange: () =>
      clients.broadcast({
        type: 'event',
        event: 'backups.changed',
        data: {},
      }),
  });
  const stopDaily = backups.daily({
    firstMs: FIRST_CHECK_MS,
    everyMs: CHECK_EVERY_MS,
  });
  return {
    backups,
    handlers: {
      'backups.status': () => backups.status(),
      'backups.setFolder': ({ folder }) => backups.setFolder(folder),
      'backups.setSharedFiles': ({ on }) => backups.setSharedFiles(on),
      'backups.run': () => backups.run(),
      'backups.setPassphrase': ({ passphrase }) =>
        backups.setPassphrase(passphrase),
      'backups.restore': async ({ name, passphrase }) => {
        const result = await backups.restore(name, passphrase);
        // After this answer has gone out: the next start swaps the backup in.
        setImmediate(restart);
        return result;
      },
    },
    async close() {
      stopDaily();
      await backups.close();
    },
  };
}
