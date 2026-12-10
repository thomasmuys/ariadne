import { localDay } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { icon } from '../icons.ts';
import { dueText, PRIORITY_LABELS } from '../task-fields.ts';
import { reminderText, reminderTime } from '../task-reminder.ts';
import {
  readTaskWords,
  type TaskWord,
  type TaskWordKind,
  type TaskWords,
  type TaskWordsProject,
} from './read-task-words.ts';

export interface TaskWordChipsOptions {
  /** The new task's text field. */
  input: HTMLInputElement;
  /** Projects `#Name` can pick; read each time the text is. */
  projects: () => readonly TaskWordsProject[];
  /** Whether the text is a task now; quick capture's notes are not read. */
  isTask?: () => boolean;
  now?: () => Date;
}

export interface TaskWordChips {
  /** The chips, under the field. Empty and hidden when nothing is read. */
  readonly element: HTMLElement;
  /** Reads the text again, after something other than typing changed it. */
  update(): void;
  /** The title and fields to save, read from the text as it is now. */
  read(): TaskWords;
  /** Forgets the chips the user took off; call once the text is saved. */
  reset(): void;
}

/** A chip's words: what the task gets, short enough for quick capture. */
function chipText(
  word: TaskWord,
  read: readonly TaskWord[],
  now: Date,
): string {
  switch (word.kind) {
    case 'due':
      return `Due ${dueText(word.dueDate, localDay(now))}`;
    case 'time': {
      const onDue = read.some(
        (w) => w.kind === 'due' && w.dueDate === localDay(word.remindAt),
      );
      return onDue
        ? `Remind ${reminderTime(word.remindAt)}`
        : `Remind ${reminderText(word.remindAt, now)}`;
    }
    case 'project':
      return word.project.name;
    case 'priority':
      return `${PRIORITY_LABELS[word.priority]} priority`;
  }
}

/**
 * Chips under a new task's field for what its words set (task words): a
 * due date, a reminder, a project, a priority. Pressing one takes it off
 * and leaves its words in the title. The chips are drawn again only when
 * what they say changes, so one is never replaced under a press.
 */
export function createTaskWordChips({
  input,
  projects,
  isTask = () => true,
  now = () => new Date(),
}: TaskWordChipsOptions): TaskWordChips {
  const element = el('div', { className: 'task-word-chips' });
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Read from the text');
  element.hidden = true;
  const skip = new Set<TaskWordKind>();
  let drawn = '';

  const read = (): TaskWords => {
    if (!isTask()) return { title: input.value.trim(), read: [], fields: {} };
    return readTaskWords(input.value, {
      projects: projects(),
      now: now(),
      skip,
    });
  };

  function chip(word: TaskWord, text: string): HTMLButtonElement {
    const remove = button('', () => {
      skip.add(word.kind);
      update();
      input.focus();
    });
    remove.className = 'task-word-chip';
    remove.dataset.kind = word.kind;
    remove.title = `Keep “${word.words}” in the title`;
    const what = word.kind === 'project' ? `project ${text}` : text;
    remove.setAttribute('aria-label', `Remove ${what}`);
    remove.append(el('span', { textContent: text }), icon('close'));
    return remove;
  }

  function update(): void {
    const at = now();
    const found = read().read;
    const words = found.map((word) => ({
      word,
      text: chipText(word, found, at),
    }));
    const key = JSON.stringify(
      words.map(({ text, word }) => [text, word.words]),
    );
    if (key === drawn) return;
    drawn = key;
    element.replaceChildren(...words.map(({ word, text }) => chip(word, text)));
    element.hidden = words.length === 0;
  }

  input.addEventListener('input', () => {
    // A cleared field starts afresh: chips taken off come back.
    if (!input.value.trim()) skip.clear();
    update();
  });

  return {
    element,
    update,
    read,
    reset() {
      skip.clear();
      update();
    },
  };
}
