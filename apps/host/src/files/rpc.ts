import type { RpcMethodName } from '@ariadne/contracts';
import type { Backups } from '../backups/backups.ts';
import type { Connection, HostContext, HostFeature } from '../host-feature.ts';
import { RpcError } from '../rpc.ts';
import { FileArchive } from './archive.ts';
import { FileUploads } from './uploads.ts';

/**
 * Stored files: windows upload images and other files for pages, and main
 * reads them, part by part, to serve `ariadne-file:`. Files nothing uses any
 * more wait in the File archive until the user deletes them for good.
 */
export function fileFeature(
  { db, workspace }: HostContext,
  backups: Pick<Backups, 'working'>,
): HostFeature<Extract<RpcMethodName, `files.${string}`>> {
  const archive = new FileArchive({
    db,
    backingUp: () => backups.working(),
    forgetStalePreviews: () => workspace.linkPreviewer.forgetStale(),
  });
  const uploads = new WeakMap<Connection, FileUploads>();
  const uploadsOf = (connection: Connection) => {
    let open = uploads.get(connection);
    if (!open) {
      open = new FileUploads(workspace.files);
      uploads.set(connection, open);
    }
    return open;
  };
  return {
    handlers: {
      'files.upload': ({ type, data }) => ({
        id: workspace.files.put(type, Buffer.from(data, 'base64')),
      }),
      'files.begin': ({ size }, connection) => ({
        upload: uploadsOf(connection).begin(size),
      }),
      'files.append': ({ upload, offset, data }, connection) => {
        uploadsOf(connection).append(
          upload,
          offset,
          Buffer.from(data, 'base64'),
        );
        return null;
      },
      'files.finish': ({ upload }, connection) =>
        uploadsOf(connection).finish(upload),
      'files.cancel': ({ upload }, connection) => {
        uploads.get(connection)?.cancel(upload);
        return null;
      },
      'files.info': ({ id }) => {
        const info = workspace.files.info(id);
        if (!info) throw new RpcError('bad_request', 'File not found');
        return info;
      },
      'files.read': ({ id, offset, length }) => {
        const slice = workspace.files.read(id, offset, length);
        return {
          type: slice.type,
          size: slice.size,
          data: Buffer.from(slice.data).toString('base64'),
        };
      },
      'files.archive': () => archive.list(),
      'files.deleteForever': ({ ids }) => ({
        deleted: archive.deleteForever(ids),
      }),
    },
    disconnect: (connection) => uploads.get(connection)?.clear(),
  };
}
