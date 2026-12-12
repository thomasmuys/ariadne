import {
  MAX_NOTE_CHARS,
  type AgentNote,
  type RunEvent,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { latestAnswer } from '../latest-answer.ts';

/** A note the run's agent saved, as its timeline gets it. */
export type RememberedEvent = Extract<RunEvent, { kind: 'remembered' }>;

/** Where a note stands as its row shows it. */
interface Shown {
  text: string;
  state: AgentNote['state'];
}

/** An edit the user is typing in a note's row. */
interface Editing {
  draft: string;
  saving: boolean;
}

export interface RunNotes {
  /** The row of a note the run saved, with Edit and Undo. */
  row(event: RememberedEvent): HTMLElement;
  /** The run shown is `runId`: loads where its notes stand now. */
  open(runId: string): void;
  /** Leaves the run: answers on their way are dropped. */
  close(): void;
}

export interface RunNotesOptions {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  onError(error: unknown): void;
}

/** What a note's row can do. */
interface RowActions {
  edit(): void;
  undo(): void;
  save(): void;
  cancel(): void;
}

/**
 * Notes a run's agent saved to its project's memory (#1076), shown in the
 * run's timeline as **Remembered: …** with **Edit** and **Undo**. Rows are
 * drawn by the timeline's virtual list, so what each note says and the edit
 * the user is typing live here, and a drawn row is changed in place: a note
 * changed in another window never replaces the field being typed in.
 */
export function createRunNotes({ api, onError }: RunNotesOptions): RunNotes {
  let runId: string | undefined;
  const shown = new Map<string, Shown>();
  const editing = new Map<string, Editing>();
  /** The row drawn for each note, while the list shows it. */
  const drawn = new Map<
    string,
    { row: HTMLLIElement; event: RememberedEvent }
  >();
  const loads = latestAnswer();

  const stateOf = (event: RememberedEvent): Shown =>
    shown.get(event.noteId) ?? { text: event.text, state: 'kept' };

  /** Draws a note's row again, if it is on screen. */
  function fill(id: string): void {
    const found = drawn.get(id);
    if (!found?.row.isConnected) return;
    const { row, event } = found;
    // A redraw keeps the focus on the button of the same name, or the row.
    const focused = document.activeElement;
    const had = focused instanceof HTMLElement && row.contains(focused);
    const name =
      focused instanceof HTMLButtonElement ? focused.textContent : '';
    drawNote(row, stateOf(event), editing.get(id), actionsFor(event));
    if (had && !row.contains(document.activeElement)) focusIn(row, name);
  }

  function take(note: AgentNote): void {
    shown.set(note.id, { text: note.text, state: note.state });
  }

  /** Takes where a note stands, redrawing its row unless it is edited. */
  function heard(note: AgentNote): void {
    if (note.runId !== runId) return;
    take(note);
    if (!editing.has(note.id)) fill(note.id);
  }

  const actionsFor = (event: RememberedEvent): RowActions => ({
    edit() {
      editing.set(event.noteId, { draft: stateOf(event).text, saving: false });
      fill(event.noteId);
    },
    undo: () => void writing(() => remove(event.noteId)),
    save: () => void writing(() => save(event)),
    cancel() {
      editing.delete(event.noteId);
      fill(event.noteId);
      focusIn(drawn.get(event.noteId)?.row, 'Edit');
    },
  });

  async function save(event: RememberedEvent): Promise<void> {
    const id = event.noteId;
    const edit = editing.get(id);
    if (!edit || edit.saving) return;
    const text = edit.draft.trim();
    if (!text || text === stateOf(event).text) {
      actionsFor(event).cancel();
      return;
    }
    edit.saving = true;
    fill(id);
    try {
      take(await api.call('projects.editNote', { id, text }));
      editing.delete(id);
    } catch (error) {
      edit.saving = false;
      onError(error);
    }
    fill(id);
    if (!editing.has(id)) focusIn(drawn.get(id)?.row, 'Edit');
  }

  async function remove(id: string): Promise<void> {
    try {
      take(await api.call('projects.removeNote', { id }));
    } catch (error) {
      onError(error);
      return;
    }
    fill(id);
    // The Undo button is gone: the row itself keeps the focus.
    focusIn(drawn.get(id)?.row, 'Undo');
  }

  /** Loads the run's notes; an answer older than a write is dropped. */
  function load(): void {
    if (runId === undefined) return;
    const mine = loads.ask();
    api
      .call('projects.runNotes', { runId })
      .then((notes) => {
        if (!mine.stale()) for (const note of notes) heard(note);
      })
      .catch((error: unknown) => {
        if (!mine.stale()) onError(error);
      });
  }

  /**
   * A write is on its way: a load asked before it would undo it on screen,
   * so it is dropped and asked again once the write is done.
   */
  async function writing(write: () => Promise<void>): Promise<void> {
    loads.drop();
    await write();
    load();
  }

  api.onHostEvent((event) => {
    if (event.event === 'projects.note') heard(event.data);
  });

  function forget(): void {
    shown.clear();
    editing.clear();
    drawn.clear();
  }

  return {
    row(event) {
      const row = el('li', { className: 'run-event run-remembered' });
      row.tabIndex = -1;
      drawn.set(event.noteId, { row, event });
      // Not on screen yet: the list puts it there.
      const { noteId } = event;
      drawNote(row, stateOf(event), editing.get(noteId), actionsFor(event));
      return row;
    },
    open(id) {
      if (runId !== id) forget();
      runId = id;
      load();
    },
    close() {
      loads.drop();
      runId = undefined;
      forget();
    },
  };
}

/** Draws a note's row: Remembered with Edit and Undo, the edit, or removed. */
function drawNote(
  row: HTMLLIElement,
  { text, state }: Shown,
  edit: Editing | undefined,
  actions: RowActions,
): void {
  row.classList.toggle('run-remembered-removed', state === 'removed');
  if (edit) {
    row.replaceChildren(...editParts(edit, actions));
    return;
  }
  const who = el('span', {
    className: 'run-who',
    textContent: state === 'removed' ? 'Removed from memory' : 'Remembered',
  });
  const words = el('p', { textContent: text });
  if (state === 'removed') {
    row.replaceChildren(who, words);
    return;
  }
  const quiet = { className: 'quiet small' };
  row.replaceChildren(
    who,
    words,
    el(
      'span',
      { className: 'run-remembered-actions' },
      button('Edit', actions.edit, quiet),
      button('Undo', actions.undo, {
        ...quiet,
        title: "Take this note off the project's Memory page",
      }),
    ),
  );
}

/** The field and buttons of a note being edited; Enter saves, Esc cancels. */
function editParts(edit: Editing, actions: RowActions): Node[] {
  const field = el('input', {
    className: 'field small',
    value: edit.draft,
    maxLength: MAX_NOTE_CHARS,
    disabled: edit.saving,
  });
  field.setAttribute('aria-label', 'Note');
  field.addEventListener('input', () => {
    edit.draft = field.value;
  });
  field.addEventListener('keydown', (key) => {
    if (key.key !== 'Enter' && key.key !== 'Escape') return;
    key.preventDefault();
    key.stopPropagation();
    if (key.key === 'Enter') actions.save();
    else actions.cancel();
  });
  queueMicrotask(() => {
    if (!edit.saving && field.isConnected) field.focus();
  });
  return [
    el('span', { className: 'run-who', textContent: 'Edit note' }),
    field,
    el(
      'span',
      { className: 'run-remembered-actions' },
      button(edit.saving ? 'Saving…' : 'Save', actions.save, {
        className: 'primary small',
        disabled: edit.saving,
      }),
      button('Cancel', actions.cancel, {
        className: 'quiet small',
        disabled: edit.saving,
      }),
    ),
  ];
}

/** Focuses the row's button named `name`, or the row when it has none. */
function focusIn(row: HTMLElement | undefined, name: string): void {
  if (!row?.isConnected) return;
  const target = [...row.querySelectorAll('button')].find(
    (each) => each.textContent === name,
  );
  (target ?? row).focus();
}
