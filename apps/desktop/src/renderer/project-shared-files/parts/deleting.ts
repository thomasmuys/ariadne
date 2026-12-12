import type { SharedEntry } from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import type { ShowNotice } from '../../notice.ts';
import { itemsText } from '../list-state.ts';

/** What **Delete** in the shared list needs of the window and the list. */
export interface DeleteOptions {
  api: Pick<AriadneBridge, 'call' | 'trashSharedFiles'>;
  showNotice: ShowNotice;
  onError(error: unknown): void;
  projectId: string;
  chosen: readonly SharedEntry[];
  /** The files are hidden: the list reads its folder again. */
  deleted(): Promise<void>;
  /** **Undo** brought them back: the keys go to `first`. */
  undone(first: string | undefined): Promise<void>;
}

/**
 * **Delete**: the host hides the chosen files at once; a notice offers
 * Undo, and once it goes main moves them to the system trash.
 */
export function deleteShared({
  api,
  showNotice,
  onError,
  projectId,
  chosen,
  deleted,
  undone,
}: DeleteOptions): void {
  const paths = chosen.map((entry) => entry.path);
  const undo = (token: string) => {
    api
      .call('sharedFiles.undoDelete', { token })
      .then(() => undone(paths[0]))
      .catch(onError);
  };
  api
    .call('sharedFiles.delete', { projectId, paths })
    .then(({ token }) => {
      const what = itemsText(chosen);
      showNotice(`Moved ${what} to the trash.`, {
        label: 'Undo',
        name: `Undo: move ${what} back`,
        run: () => undo(token),
        expire: () => {
          api.trashSharedFiles(token).catch(onError);
        },
      });
      return deleted();
    })
    .catch(onError);
}
