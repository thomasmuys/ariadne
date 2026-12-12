import type { Project, RpcInput } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import type { InstructionsFollower } from '../project-instructions/follow-instructions.ts';
import type { RepositoryFollower } from '../project-instructions/follow-repositories.ts';
import type { MemoryFollower } from '../project-memory/follow-memory.ts';
import type { ShowNotice } from '../notice.ts';
import type { SharedFilesUi } from '../project-shared-files/shared-ui.ts';
import type { CloneUi } from '../repository-clone/clone-ui.ts';
import type { SettingEntry } from '../settings/settings-section.ts';

/** The fields of a project `projects.update` changes, less its id. */
export type ProjectChanges = Omit<RpcInput<'projects.update'>, 'id'>;

/**
 * What a group of Settings › Projects gets to draw and save the chosen
 * project's settings with.
 */
export interface ProjectSettingsContext {
  readonly api: Pick<AriadneBridge, 'call' | 'pickFolders'>;
  /** Each project's instructions as the window last heard them. */
  readonly instructions: Pick<
    InstructionsFollower,
    'get' | 'load' | 'onChange'
  >;
  /** Each project's memory, and **Use my Memory in this project**. */
  readonly memory: Pick<
    MemoryFollower,
    'get' | 'load' | 'onChange' | 'usePersonal'
  >;
  /** Each project's shared folder, and making, choosing and stopping it. */
  readonly shared: Pick<
    SharedFilesUi,
    'follower' | 'open' | 'make' | 'choose' | 'stop'
  >;
  /** Repositories being cloned, and **Add repository…**. */
  readonly clones: CloneUi;
  /** Each project's repositories' own instruction files. */
  readonly repositories: Pick<
    RepositoryFollower,
    'get' | 'load' | 'onChange' | 'follow'
  >;
  /**
   * Saves `changes` to project `id`, and shows the host's answer in every
   * view of this window. Errors are reported for the caller; it settles
   * with the saved project, or rejects.
   */
  save(id: string, changes: ProjectChanges): Promise<Project>;
  /** Shows a project the host answered with, from any other call. */
  take(project: Project): void;
  /** Archives or restores a project, with Undo; settles once saved. */
  setArchived(project: Project, archived: boolean): Promise<void>;
  /** Tells the window project `id` was deleted; the keyboard goes to the picker. */
  deleted(id: string): void;
  showNotice: ShowNotice;
  onError(error: unknown): void;
  /** Draws the chosen project's settings again, once nothing is in use. */
  redraw(): void;
  /** Where a group places a popover (the icon picker), inside the pane. */
  readonly layer: HTMLElement;
  /** Focuses the control drawn with `data-focus-key` `key`, if any. */
  focus(key: string): void;
}

/** A mounted group: draws its fields for the chosen project. */
export interface ProjectSettingsPart {
  /**
   * The group's fields for `project`, drawn anew each time the project or
   * its settings change. Give each control a `data-focus-key`, so the
   * keyboard stays on it across a redraw.
   */
  draw(project: Project): Node[];
  /** Runs when the section shows, to load what the group offers. */
  show?(): void;
  /** Runs when the section is left: drop answers on their way, close popovers. */
  hide?(): void;
}

/**
 * One group of a project's settings, under its own heading in Settings ›
 * Projects. A feature adds the settings it keeps per project as a group of
 * its own, listed once in `groups.ts`.
 */
export interface ProjectSettingsGroup {
  /** The group's element is `project-settings-<id>`, its heading `…-title`. */
  id: string;
  title: string;
  /** The settings in it that the Settings search finds. */
  settings: readonly SettingEntry[];
  mount(context: ProjectSettingsContext): ProjectSettingsPart;
}
