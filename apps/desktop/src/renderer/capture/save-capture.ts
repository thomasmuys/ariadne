import {
  MAX_TASK_TITLE_CHARS,
  type CapturedWebPage,
  type Task,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import type {
  TaskWordFields,
  TaskWords,
} from '../task-words/read-task-words.ts';
import {
  captureTarget,
  rememberTarget,
  targetText,
  type ChosenTarget,
} from './capture-target.ts';

export type CaptureKind = 'note' | 'task';

/** What the box says while empty: where the note goes, or a task. */
export function capturePlaceholder(
  kind: CaptureKind,
  target: ChosenTarget | undefined,
): string {
  return kind === 'task' ? 'Add a task' : `Add a note to ${targetText(target)}`;
}

/** Why `text` can't be saved as `kind`, in words for the user, if it can't. */
export function captureProblem(
  kind: CaptureKind,
  text: string,
): string | undefined {
  return kind === 'task' && text.length > MAX_TASK_TITLE_CHARS
    ? `A task title can be at most ${MAX_TASK_TITLE_CHARS} characters.`
    : undefined;
}

/**
 * Set the first time anything is captured, so Home's first-start guide can
 * tick off quick capture. App windows share this storage.
 */
export const CAPTURED_KEY = 'ariadne:captured';

/**
 * What to save: the text, for a task the fields its words set, and for a
 * note where it goes and what it carries beside its text.
 */
export interface Capture {
  kind: CaptureKind;
  text: string;
  fields?: TaskWordFields;
  /** A note's place; the Inbox when left out. */
  target?: ChosenTarget | undefined;
  pictures?: string[];
  webPage?: CapturedWebPage | undefined;
}

/** A note's place: the project its words name, else the one chosen. */
export function noteTarget(
  words: TaskWords,
  chosen: ChosenTarget | undefined,
): ChosenTarget | undefined {
  const named = words.read.find((word) => word.kind === 'project');
  return named?.kind === 'project'
    ? { kind: 'project', id: named.project.id, name: named.project.name }
    : chosen;
}

export type CaptureStorage = Pick<
  Storage,
  'getItem' | 'setItem' | 'removeItem'
>;

export type SavedCapture =
  | { kind: 'task'; task: Task }
  | { kind: 'note'; page: { pageId: string; title: string } };

/**
 * Saves captured text as a new task, or as a note at the end of its
 * target, and notes in `storage` that something was captured and where a
 * note went. Returns the new task or the page a note went to.
 */
export async function saveCapture(
  api: Pick<AriadneBridge, 'call'>,
  capture: Capture,
  storage: CaptureStorage = localStorage,
): Promise<SavedCapture> {
  const { kind, text, fields = {}, target, pictures = [], webPage } = capture;
  let saved: SavedCapture;
  if (kind === 'task') {
    saved = {
      kind,
      task: await api.call('tasks.create', { title: text, ...fields }),
    };
  } else {
    const page = await api.call('capture.note', {
      text,
      target: captureTarget(target),
      pictures,
      ...(webPage ? { webPage } : {}),
    });
    saved = { kind, page };
    rememberTarget(storage, target);
  }
  if (storage.getItem(CAPTURED_KEY) === null)
    storage.setItem(CAPTURED_KEY, new Date().toISOString());
  return saved;
}
