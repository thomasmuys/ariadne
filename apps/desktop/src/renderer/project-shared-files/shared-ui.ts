import type { SharedFolderState } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import type { FollowHostApi } from '../follow-host.ts';
import type { ShowNotice } from '../notice.ts';
import type { Shell } from '../shell.ts';
import { folderName } from '../project-workspace/workspace-state.ts';
import {
  followSharedFolder,
  type SharedFolderFollower,
} from './follow-shared-folder.ts';

/** What the shared folder's actions use of the window. */
export interface SharedFilesUiOptions {
  api: FollowHostApi &
    Pick<AriadneBridge, 'call' | 'pickFolders' | 'openFolder'>;
  showNotice: ShowNotice;
  onError(error: unknown): void;
  /** Opens the project's settings at its Shared files group. */
  openSettings(projectId: string): void;
}

/** A project's shared folder in the window: what it is, and what can be done. */
export interface SharedFilesUi {
  readonly follower: SharedFolderFollower;
  /**
   * **Open shared files**: shows the folder in the system file manager.
   * With none yet it makes one first; with one that is gone it opens
   * Settings, where it can be made again or found.
   */
  open(projectId: string): Promise<void>;
  /** **Make a shared folder**, or **Make it again** where it was. */
  make(projectId: string): Promise<void>;
  /** **Choose a folder…**, **Change…** and **Find it**: shares a folder the user picks, with Undo. */
  choose(projectId: string): Promise<void>;
  /** **Stop sharing**, with Undo. The folder and its files stay. */
  stop(projectId: string): Promise<void>;
}

/** The path a state names, if any. */
const pathOf = (state: SharedFolderState | undefined): string | null =>
  state && state.state !== 'none' ? state.path : null;

export function createSharedFilesUi({
  api,
  showNotice,
  onError,
  openSettings,
}: SharedFilesUiOptions): SharedFilesUi {
  const follower = followSharedFolder(api, onError);

  /** The state now, asking the host when the window has not heard yet. */
  async function current(projectId: string): Promise<SharedFolderState> {
    const known = follower.get(projectId);
    if (known) return known;
    await follower.load(projectId);
    return follower.get(projectId) ?? { projectId, state: 'none' };
  }

  /** Puts the shared folder back as it was before a change, for Undo. */
  const undoTo = (projectId: string, before: string | null) => ({
    label: 'Undo',
    name: 'Undo the shared folder change',
    run: () => {
      follower.set(projectId, before).catch(onError);
    },
  });

  async function make(projectId: string): Promise<void> {
    const before = follower.get(projectId);
    const state = await follower.make(projectId);
    if (state.state !== 'ready') return;
    const path = state.path;
    showNotice(
      before?.state === 'missing'
        ? `Made ${folderName(path)} again.`
        : `Made the shared folder ${folderName(path)}. You and agents can put files there.`,
      {
        label: 'Open folder',
        name: `Open ${folderName(path)}`,
        run: () => {
          api.openFolder(path).catch(onError);
        },
      },
    );
  }

  async function open(projectId: string): Promise<void> {
    let state = await current(projectId);
    if (state.state === 'none') {
      await make(projectId);
      state = follower.get(projectId) ?? state;
    }
    if (state.state === 'ready') await api.openFolder(state.path);
    else openSettings(projectId);
  }

  async function choose(projectId: string): Promise<void> {
    const [path] = await api.pickFolders('shared');
    if (path === undefined) return;
    const was = follower.get(projectId);
    const before = pathOf(was);
    if (before === path) return;
    await follower.set(projectId, path);
    // A folder that was gone can't be shared again: no Undo back to it.
    showNotice(
      `Sharing ${folderName(path)} with the project’s agents.`,
      was?.state === 'missing' ? undefined : undoTo(projectId, before),
    );
  }

  async function stop(projectId: string): Promise<void> {
    const was = follower.get(projectId);
    const before = pathOf(was);
    if (before === null) return;
    await follower.set(projectId, null);
    showNotice(
      `Stopped sharing ${folderName(before)}. Its files stay where they are.`,
      was?.state === 'missing' ? undefined : undoTo(projectId, before),
    );
  }

  return { follower, open, make, choose, stop };
}

/**
 * **Open shared files** in Ctrl+K, for the chosen project or the open
 * page's, while it is in use.
 */
export function addSharedFilesCommand(
  shell: Pick<
    Shell,
    | 'commands'
    | 'connected'
    | 'projects'
    | 'selectedProject'
    | 'current'
    | 'pagesById'
    | 'run'
  >,
  ui: Pick<SharedFilesUi, 'open'>,
): void {
  const chosen = (): string | undefined => {
    const id =
      shell.selectedProject ??
      (shell.current && shell.pagesById.get(shell.current.id)?.projectId) ??
      undefined;
    return id !== undefined &&
      shell.connected &&
      shell.projects.some((p) => p.id === id)
      ? id
      : undefined;
  };
  shell.commands.add({
    id: 'projects.sharedFiles',
    title: 'Open shared files',
    keywords: [
      'shared folder',
      'files',
      'documents',
      'reports',
      'screenshots',
      'hand-off',
      'agents',
    ],
    enabled: () => chosen() !== undefined,
    run: () => {
      const id = chosen();
      if (id !== undefined) shell.run(ui.open(id));
    },
  });
}
