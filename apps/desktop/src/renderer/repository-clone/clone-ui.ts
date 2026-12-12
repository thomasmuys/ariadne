import type { Project, RepositoryClone } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import type { FollowHostApi } from '../follow-host.ts';
import type { ShowNotice } from '../notice.ts';
import { openCloneDialog } from './clone-dialog.ts';
import { fixFor } from './clone-text.ts';
import { followClones, type CloneFollower } from './follow-clones.ts';

export interface CloneUiOptions {
  api: FollowHostApi &
    Pick<AriadneBridge, 'call' | 'pickFolders' | 'openFolder'>;
  showNotice: ShowNotice;
  onError(error: unknown): void;
  /** Opens Settings on a section, as `section#anchor`. */
  openSettings(target: string): void;
  /** Opens Settings › Projects at the project's Folders group. */
  openFolders(projectId: string): void;
}

/** Cloning repositories in the window: the list, and the dialog. */
export interface CloneUi {
  readonly follower: CloneFollower;
  /**
   * **Add repository…** for `project`; with `retry`, starting from a clone
   * that failed. The keyboard goes back to `opener` when it closes.
   */
  open(
    project: Pick<Project, 'id' | 'name'>,
    opener: HTMLElement | null,
    retry?: RepositoryClone,
  ): void;
  /**
   * The fix for a clone that failed: **Sign in as …** opens Settings ›
   * Identities, the others open the dialog again with its address.
   */
  fix(
    project: Pick<Project, 'id' | 'name'>,
    clone: RepositoryClone,
    opener: HTMLElement | null,
  ): void;
}

/**
 * The window's clones (#1199). A clone started here that ends while its
 * dialog is closed says so in a notice, with a way to its project's folders.
 */
export function createCloneUi(options: CloneUiOptions): CloneUi {
  const follower = followClones(options.api, options.onError);
  /** Clones started in this window, still working. */
  const started = new Set<string>();
  let dialog: { close(): void; following(): string | undefined } | undefined;

  follower.onChange((clones) => {
    for (const clone of clones) {
      if (!started.has(clone.id) || clone.state === 'cloning') continue;
      started.delete(clone.id);
      if (dialog?.following() === clone.id) continue;
      tellEnded(clone);
    }
  });

  function tellEnded(clone: RepositoryClone): void {
    if (clone.state === 'done')
      options.showNotice(`Cloned ${clone.name} into ${clone.folder}.`);
    else if (clone.state === 'failed')
      options.showNotice(`Couldn’t clone ${clone.name}.`, {
        label: 'Show',
        name: `Show why ${clone.name} wasn’t cloned`,
        run: () => options.openFolders(clone.projectId),
      });
  }

  const ui: CloneUi = {
    follower,
    fix(project, clone, opener) {
      if (fixFor(clone.problem?.kind ?? 'failed') === 'sign-in') {
        options.openSettings('identities');
        return;
      }
      follower.dismiss(clone.id).catch(options.onError);
      ui.open(project, opener, clone);
    },
    open(project, opener, retry) {
      dialog?.close();
      dialog = openCloneDialog({
        api: options.api,
        clones: {
          ...follower,
          start: async (...args) => {
            const clone = await follower.start(...args);
            started.add(clone.id);
            return clone;
          },
        },
        project,
        opener,
        retry: retry && { address: retry.url, folder: retry.folder },
        pickFirst:
          retry !== undefined &&
          fixFor(retry.problem?.kind ?? 'failed') === 'pick-folder',
        openIdentities: () => options.openSettings('identities'),
        onError: options.onError,
        onClose: () => (dialog = undefined),
      });
    },
  };
  return ui;
}
