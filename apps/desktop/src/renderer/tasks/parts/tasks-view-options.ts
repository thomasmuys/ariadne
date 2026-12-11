import type { Project, Task } from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import type { StarButton } from '../../shortcuts.ts';
import type { MountEditor } from '../task-descriptions.ts';
import type { TaskTrashOptions } from './task-delete-undo.ts';

/** What the task view needs from the window it lives in. */
export interface TasksViewOptions {
  root: HTMLElement;
  api: Pick<
    AriadneBridge,
    'call' | 'onHostEvent' | 'openWebLink' | 'openExternal'
  >;
  onError: (error: unknown) => void;
  /** Shows a task's description, or a comment on it, in an editor. */
  mountEditor: MountEditor;
  /**
   * Remembers the layout, the filters, the table's columns and the saved view
   * each project shows. Defaults to `localStorage`.
   */
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  /** Stars the open task; shown next to its title. */
  starButton?: StarButton;
  /** Called with the task the detail pane shows, or undefined when it closes. */
  onTaskShown?(id: string | undefined): void;
  /** Called after this view renamed or deleted a task. */
  onTasksChanged?(): void;
  /** The notice that offers Undo after a delete, and the sidebar's Trash. */
  trash?: TaskTrashOptions;
  /** Opens a page that mentions the open task. */
  openPage?: (id: string) => void;
  /** Opens the new run form for a task; the open task lists its runs. */
  startRun?: (task: Task) => void;
  /** Opens one of the open task's runs. */
  openRun?: (id: string) => void;
  /** Called with the tasks whenever the view's copy of them changes. */
  onTasks?: (tasks: readonly Task[]) => void;
  /** Today as `YYYY-MM-DD`; for tests. */
  today?: () => string;
  /** The projects a task can be moved to. */
  projects?: () => readonly Project[];
  /** Archived projects, whose tasks All projects leaves out. */
  archivedProjects?: () => readonly Project[];
}
