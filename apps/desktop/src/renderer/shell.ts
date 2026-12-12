import type { DailyNote, Page, Project, Task } from '@ariadne/contracts';
import type { Editor, UpdateBatcher } from '@ariadne/editor';
import type * as Y from 'yjs';
import {
  shiftAllowed,
  windowKeyParts,
  type WindowKey,
} from '../browser-tabs/shortcuts.ts';
import type { AriadneBridge } from '../ipc.ts';
import type { CommandRegistry } from './commands/registry.ts';
import { dialogOpen } from './modal.ts';
import type { ShowNotice } from './notice.ts';
import type { LatestAnswer } from './latest-answer.ts';
import type { OpenVersion } from './project-instructions/told-text.ts';

/** Finds an element the window's HTML is known to have. */
export const $ = <T extends HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;

/** Whether the window runs on macOS, where Cmd takes Ctrl's place. */
export const isMac = (): boolean => navigator.platform.startsWith('Mac');

/** True when the platform's command key (Cmd on macOS, else Ctrl) is down. */
export function commandKey(event: KeyboardEvent | MouseEvent): boolean {
  return isMac() ? event.metaKey : event.ctrlKey;
}

/**
 * Runs `run` on the command key plus `key` (a lower-case letter, or slash),
 * without Alt, and without Shift unless the key may take it (`shiftAllowed`)
 * or names it (`shift+u`).
 * The key must be one of `WINDOW_KEYS`, so web pages in the browser pass it
 * on too. A key the editor already used is left alone: on a German layout
 * Ctrl+/ is Ctrl+Shift+7, the numbered list. A held key runs once, and
 * nothing runs behind a modal dialog but the shortcut sheet's own key, which
 * checks for other dialogs itself.
 */
export function onCommandKey(
  key: Exclude<WindowKey, '\\'>,
  run: () => void,
): void {
  const { letter, shift } = windowKeyParts(key);
  const shiftMatches = (event: KeyboardEvent) =>
    shift ? event.shiftKey : !event.shiftKey || shiftAllowed(key);
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || (key !== '/' && dialogOpen())) return;
    if (
      commandKey(event) &&
      !event.altKey &&
      shiftMatches(event) &&
      event.key.toLowerCase() === letter
    ) {
      event.preventDefault();
      if (!event.repeat) run();
    }
  });
}

export const LAST_PAGE_KEY = 'ariadne:last-page';
export const PROJECT_KEY = 'ariadne:project';
/** Origin for updates that come from the host, so they are not sent back. */
export const FROM_HOST = Symbol('host');

/** An open page's document and the batcher that saves it. */
export interface Session {
  id: string;
  doc: Y.Doc;
  batcher: UpdateBatcher;
}

/**
 * What the parts of the main window (sidebar, open page, links, task chips,
 * projects, daily notes) share: the data they show and the actions that
 * cross between them. `renderer.ts` makes it and wires the actions; the
 * parts read and change it in place.
 */
export interface Shell {
  readonly api: AriadneBridge;
  /** What the Ctrl+K palette can run; each part adds its own. */
  readonly commands: CommandRegistry;

  /** Every page, with titles still being typed kept over stored ones. */
  pages: Page[];
  /** The projects in use, in rail order; archived ones are apart. */
  projects: Project[];
  /** Archived projects: out of the rail, lists and search, kept readable. */
  archivedProjects: Project[];
  /** The project the sidebar and tasks show, or undefined for all of them. */
  selectedProject: string | undefined;
  connected: boolean;
  /** The open page. */
  current: (Session & { editor: Editor }) | undefined;
  /** Pages closed with edits the host has not confirmed yet; retried on save. */
  readonly unsaved: Set<Session>;
  /** Titles typed but not yet stored, by page id. */
  readonly pendingRenames: Map<string, string>;
  /** The sidebar item that keeps the tree's tab stop. */
  focusedId: string | undefined;
  /** Opens in progress; while one runs, a refresh must not pick a page itself. */
  opening: number;
  /** Every open asks anew, so a slower earlier open gives way. */
  readonly opens: LatestAnswer;
  /**
   * Renames and icon changes the host has confirmed: each drops it, to spot
   * lists fetched before one.
   */
  readonly renames: LatestAnswer;
  /** Every task as last loaded, for chips, the daily note and project home. */
  taskList: readonly Task[];
  /** Set once tasks have loaded; until then chips don't call tasks deleted. */
  tasksReady: boolean;
  /** Every daily note, oldest first, as last loaded with the page list. */
  dailyNotes: DailyNote[];
  /** Every page by id, as link chips show them; rebuilt with the tree. */
  pagesById: Map<string, Page>;

  /** Reports a failed promise in the notice bar. */
  run(work: Promise<unknown>): void;
  showError(error: unknown): void;
  /** Says something in the notice bar, with a button such as Undo if given. */
  showNotice: ShowNotice;

  // Pages and the sidebar.
  openPage(id: string): Promise<void>;
  closePage(keepEdits?: boolean): Promise<void>;
  dropSession(session: Session): void;
  /** Saves pages and task descriptions. */
  saveAll(): Promise<boolean>;
  refresh(): Promise<void>;
  renderTree(): void;
  showEmpty(): void;
  openFirstShown(): Promise<void>;
  loadBacklinks(): Promise<void>;

  // Views.
  showPages(next?: string): void;
  showTasks(taskId?: string): void;
  /** Leaves any other view for page `id` and opens it. */
  leaveForPage(id: string): void;
  /** Opens page `id` with its History on `versionId`; just the page for null. */
  openVersion: OpenVersion;
  /** Shows a view that takes the page's place, such as `browser`. */
  showView(name: string): void;

  // Tasks, daily notes and projects.
  loadTasks(): Promise<void>;
  /** Takes tasks this window changed: the host tells only other windows. */
  takeTasks(changed: readonly Task[]): void;
  renderDaily(): void;
  renderPageProject(): void;
  /** Draws the project home, Home and the Calendar again where they show: tasks or the project changed. */
  renderHome(): void;
}
