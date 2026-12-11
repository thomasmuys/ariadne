import { isArchived, TaskTitle, type Project } from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { el } from './dom.ts';
import { errorText } from './error-text.ts';
import {
  readTaskWords,
  type TaskWordFields,
} from './task-words/read-task-words.ts';
import { createTaskWordChips } from './task-words/task-word-chips.ts';
import { latestAnswer } from './latest-answer.ts';

export type CaptureKind = 'note' | 'task';

const LABELS: Record<CaptureKind, { kind: string; placeholder: string }> = {
  note: { kind: 'Note', placeholder: 'Add a note to Inbox' },
  task: { kind: 'Task', placeholder: 'Add a task' },
};

const MAX_TASK_TITLE = TaskTitle.maxLength ?? 500;

/** Why `text` can't be saved as `kind`, in words for the user, if it can't. */
export function captureProblem(
  kind: CaptureKind,
  text: string,
): string | undefined {
  return kind === 'task' && text.length > MAX_TASK_TITLE
    ? `A task title can be at most ${MAX_TASK_TITLE} characters.`
    : undefined;
}

/**
 * Set the first time anything is captured, so Home's first-start guide can
 * tick off quick capture. App windows share this storage.
 */
export const CAPTURED_KEY = 'ariadne:captured';

/** What to save: the text, and for a task the fields its words set. */
export interface Capture {
  kind: CaptureKind;
  text: string;
  fields?: TaskWordFields;
}

/**
 * Saves captured text as a new task, or as a note at the end of Inbox, and
 * notes in `storage` that something was captured.
 */
export async function saveCapture(
  api: Pick<AriadneBridge, 'call'>,
  { kind, text, fields = {} }: Capture,
  storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
): Promise<void> {
  if (kind === 'task')
    await api.call('tasks.create', { title: text, ...fields });
  else await api.call('inbox.add', { text });
  if (storage.getItem(CAPTURED_KEY) === null)
    storage.setItem(CAPTURED_KEY, new Date().toISOString());
}

/**
 * The hint's words, keys in `kbd`: the usual one, or for a note whose words
 * would set a task's fields, how to make it a task.
 */
function hintLine(taskWords: boolean): (Node | string)[] {
  const key = (name: string) => el('kbd', { textContent: name });
  return taskWords
    ? [key('Tab'), ' makes it a task with its date, project or priority']
    : [
        key('Enter'),
        ' saves · ',
        key('Tab'),
        ' note or task · ',
        key('Esc'),
        ' closes',
      ];
}

/**
 * Quick capture's task words: the chips under the box, the projects
 * `#Name` picks (asked again each time the window shows) and the hint that
 * a note's words would set a task's fields.
 */
function createCaptureWords(
  api: Pick<AriadneBridge, 'call'>,
  input: HTMLInputElement,
  hint: HTMLElement,
  kind: () => CaptureKind,
) {
  let projects: readonly Project[] = [];
  const projectLists = latestAnswer();
  let taskHint: boolean | undefined;
  const chips = createTaskWordChips({
    input,
    projects: () => projects,
    isTask: () => kind() === 'task',
  });
  hint.before(chips.element);

  /** In a note, says when Tab would read the words. */
  const showHint = () => {
    const words =
      kind() === 'note' &&
      readTaskWords(input.value, { projects, now: new Date() }).read.length > 0;
    if (words === taskHint) return;
    taskHint = words;
    hint.replaceChildren(...hintLine(words));
  };
  input.addEventListener('input', showHint);
  const update = () => {
    chips.update();
    showHint();
  };
  return {
    chips,
    update,
    async loadProjects() {
      const asked = projectLists.ask();
      try {
        const answer = await api.call('projects.list');
        // Each show asks again; only the latest answer counts.
        if (asked.stale()) return;
        // `#Name` picks only projects in use.
        projects = answer.filter((project) => !isArchived(project));
      } catch {
        // Without them, `#Name` stays in the title; the save still works.
        return;
      }
      update();
    },
  };
}

/**
 * The quick capture box: one line of text, Enter saves it as a note in the
 * Inbox, Tab switches to a task first, Escape closes. A task's words can
 * set its due date, reminder, project and priority, shown as chips in place
 * of the hint. The text stays when saving fails, so nothing typed is lost.
 */
export function createCapture(
  root: HTMLElement,
  api: Pick<AriadneBridge, 'call' | 'closeCapture'>,
) {
  root.innerHTML = `
    <form class="capture" autocomplete="off">
      <button type="button" class="capture-kind" title="Switch between note and task (Tab)"></button>
      <input class="capture-text" aria-label="Capture" spellcheck="true" maxlength="10000" />
    </form>
    <p class="capture-hint"></p>
    <p class="capture-error" role="alert" hidden></p>`;
  const form = root.querySelector('form')!;
  const kindButton = root.querySelector<HTMLButtonElement>('.capture-kind')!;
  const input = root.querySelector<HTMLInputElement>('.capture-text')!;
  const hint = root.querySelector<HTMLElement>('.capture-hint')!;
  const errorLine = root.querySelector<HTMLElement>('.capture-error')!;
  let kind: CaptureKind = 'note';
  let saving = false;
  const words = createCaptureWords(api, input, hint, () => kind);
  const { chips } = words;

  const showError = (message: string | null) => {
    errorLine.textContent = message ?? '';
    errorLine.hidden = message === null;
  };
  const setKind = (next: CaptureKind) => {
    kind = next;
    kindButton.textContent = LABELS[kind].kind;
    kindButton.dataset.kind = kind;
    input.placeholder = LABELS[kind].placeholder;
    words.update();
  };
  const reset = () => {
    input.value = '';
    chips.reset();
    setKind('note');
    showError(null);
  };
  const close = () => api.closeCapture();

  const save = async () => {
    if (saving) return;
    const { title: text, fields } = chips.read();
    if (!text) return;
    const problem = captureProblem(kind, text);
    if (problem) {
      showError(problem);
      return;
    }
    saving = true;
    input.readOnly = true;
    showError(null);
    try {
      await saveCapture(api, { kind, text, fields });
      reset();
      close();
    } catch (error) {
      showError(`Not saved: ${errorText(error)}`);
    } finally {
      saving = false;
      input.readOnly = false;
    }
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void save();
  });
  kindButton.addEventListener('click', () => {
    setKind(kind === 'note' ? 'task' : 'note');
    input.focus();
  });
  input.addEventListener('keydown', (event) => {
    const firstChip = chips.element.querySelector('button');
    if (event.key === 'Tab' && event.shiftKey && firstChip) {
      // Tab switches the kind, so Shift+Tab reaches the chips.
      event.preventDefault();
      firstChip.focus();
    } else if (event.key === 'Tab') {
      event.preventDefault();
      setKind(kind === 'note' ? 'task' : 'note');
    } else if (event.key === 'Escape') {
      event.preventDefault();
      // A deliberate cancel: start empty next time.
      if (!saving) reset();
      close();
    }
  });
  chips.element.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    input.focus();
  });
  setKind('note');

  return {
    /**
     * Called each time the window shows: puts the cursor at the end of the
     * box, so the first keystroke never replaces text kept from before.
     */
    focus() {
      input.focus();
      const end = input.value.length;
      input.setSelectionRange(end, end);
      // Projects may have changed while the window was hidden.
      void words.loadProjects();
    },
    get kind() {
      return kind;
    },
  };
}
