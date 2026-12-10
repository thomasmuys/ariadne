import type { Project } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { captureProblem, saveCapture, type CaptureKind } from '../capture.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { createTaskWordChips } from '../task-words/task-word-chips.ts';

export interface HomeCaptureOptions {
  api: Pick<AriadneBridge, 'call'>;
  /** Where a capture is noted, for the first-start guide. */
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  /** After a save: a new task should show in the lists that hold tasks. */
  saved(kind: CaptureKind): void;
  /** Projects a task's `#Name` can pick. */
  projects(): readonly Project[];
  now(): Date;
}

export interface HomeCapture {
  readonly element: HTMLElement;
}

const PLACEHOLDER: Record<CaptureKind, string> = {
  task: 'Add a task',
  note: 'Add a note to Inbox',
};

const SAVED: Record<CaptureKind, string> = {
  task: 'Task added.',
  note: 'Note added to Inbox.',
};

/**
 * Home's capture box: one line that Enter saves as a task or as a note in
 * Inbox, like quick capture. Tab is left alone here, since it moves focus in
 * the main window; the kind is two toggle buttons instead. The text stays
 * when saving fails, so nothing typed is lost.
 */
export function createHomeCapture({
  api,
  storage,
  saved,
  projects,
  now,
}: HomeCaptureOptions): HomeCapture {
  let kind: CaptureKind = 'task';
  let saving = false;
  const input = el('input', {
    className: 'field home-capture-text',
    maxLength: 10_000,
    spellcheck: true,
    autocomplete: 'off',
  });
  input.setAttribute('aria-label', 'Capture');
  const kinds = el('div', { className: 'home-capture-kinds' });
  kinds.setAttribute('role', 'group');
  kinds.setAttribute('aria-label', 'Save as');
  const toggles = (['task', 'note'] as const).map((value) => {
    const toggle = button(value === 'task' ? 'Task' : 'Note', () => {
      setKind(value);
      input.focus();
    });
    toggle.className = 'quiet small';
    toggle.dataset.kind = value;
    kinds.append(toggle);
    return toggle;
  });
  const add = el('button', { type: 'submit', textContent: 'Add' });
  const status = el('p', { className: 'home-capture-status hint' });
  status.setAttribute('role', 'status');
  const form = el('form', { className: 'home-capture' }, kinds, input, add);
  form.setAttribute('aria-label', 'Capture');
  const chips = createTaskWordChips({
    input,
    projects,
    isTask: () => kind === 'task',
    now,
  });
  const element = el('div', {}, form, chips.element, status);

  function setKind(next: CaptureKind): void {
    kind = next;
    input.placeholder = PLACEHOLDER[kind];
    for (const toggle of toggles) {
      toggle.setAttribute('aria-pressed', String(toggle.dataset.kind === kind));
    }
    chips.update();
  }

  async function save(): Promise<void> {
    const { title: text, fields } = chips.read();
    if (saving || !text) return;
    const problem = captureProblem(kind, text);
    if (problem) {
      status.textContent = problem;
      return;
    }
    saving = true;
    input.readOnly = true;
    const savedKind = kind;
    try {
      await saveCapture(api, { kind: savedKind, text, fields }, storage);
      input.value = '';
      chips.reset();
      status.textContent = SAVED[savedKind];
      saved(savedKind);
    } catch (error) {
      status.textContent = `Not saved: ${errorText(error)}`;
    } finally {
      saving = false;
      input.readOnly = false;
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void save();
  });
  input.addEventListener('input', () => {
    if (status.textContent) status.textContent = '';
  });
  setKind('task');
  return { element };
}
