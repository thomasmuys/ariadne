import type { Project } from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import type { RunList } from '../state/run-list.ts';
import type { SavedPrompts } from './saved-prompts.ts';
import type { ShowNotice } from '../../notice.ts';

export type RunsApi = Pick<
  AriadneBridge,
  'call' | 'copyText' | 'onHostEvent' | 'watchRuns'
>;

/**
 * What the runs view's parts share. The view changes the fields as the user
 * moves around, so parts read them live, never from a copy.
 */
export interface RunsContext {
  readonly api: RunsApi;
  /** The runs the view knows, by id. */
  readonly list: RunList;
  /** Saved prompts, which the run and schedule forms offer. */
  readonly prompts: SavedPrompts;
  readonly projects: () => readonly Project[];
  /** Archived projects: All projects leaves their runs out. */
  readonly archivedProjects: () => readonly Project[];
  /** The project the sidebar shows, or undefined for all of them. */
  readonly selectedProject: () => string | undefined;
  /** Shows a notice, maybe with a button such as Undo. */
  readonly onNotice: ShowNotice;
  readonly onError: (error: unknown) => void;
  visible: boolean;
  connected: boolean;
  /** The run shown, or undefined for the new run form. */
  selected: string | undefined;
  /** The pane shows the schedules, not a run or the new run form. */
  schedules: boolean;
}
