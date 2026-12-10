import { TaskTitle } from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { errorText } from './error-text.ts';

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

/**
 * Saves captured text as a new task, or as a note at the end of Inbox, and
 * notes in `storage` that something was captured.
 */
export async function saveCapture(
  api: Pick<AriadneBridge, 'call'>,
  { kind, text }: { kind: CaptureKind; text: string },
  storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
): Promise<void> {
  if (kind === 'task') await api.call('tasks.create', { title: text });
  else await api.call('inbox.add', { text });
  if (storage.getItem(CAPTURED_KEY) === null)
    storage.setItem(CAPTURED_KEY, new Date().toISOString());
}

/**
 * The quick capture box: one line of text, Enter saves it as a note in the
 * Inbox, Tab switches to a task first, Escape closes. The text stays when
 * saving fails, so nothing typed is lost.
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
    <p class="capture-hint"><kbd>Enter</kbd> saves · <kbd>Tab</kbd> note or task · <kbd>Esc</kbd> closes</p>
    <p class="capture-error" role="alert" hidden></p>`;
  const form = root.querySelector('form')!;
  const kindButton = root.querySelector<HTMLButtonElement>('.capture-kind')!;
  const input = root.querySelector<HTMLInputElement>('.capture-text')!;
  const errorLine = root.querySelector<HTMLElement>('.capture-error')!;
  let kind: CaptureKind = 'note';
  let saving = false;

  const showError = (message: string | null) => {
    errorLine.textContent = message ?? '';
    errorLine.hidden = message === null;
  };
  const setKind = (next: CaptureKind) => {
    kind = next;
    kindButton.textContent = LABELS[kind].kind;
    kindButton.dataset.kind = kind;
    input.placeholder = LABELS[kind].placeholder;
  };
  const reset = () => {
    input.value = '';
    setKind('note');
    showError(null);
  };
  const close = () => api.closeCapture();

  const save = async () => {
    if (saving) return;
    const text = input.value.trim();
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
      await saveCapture(api, { kind, text });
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
    if (event.key === 'Tab') {
      event.preventDefault();
      setKind(kind === 'note' ? 'task' : 'note');
    } else if (event.key === 'Escape') {
      event.preventDefault();
      // A deliberate cancel: start empty next time.
      if (!saving) reset();
      close();
    }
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
    },
    get kind() {
      return kind;
    },
  };
}
