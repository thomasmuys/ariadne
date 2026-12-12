import type { AriadneBridge } from '../../ipc.ts';
import type { TaskWordChips } from '../task-words/task-word-chips.ts';
import { createNoteExtras, type NoteExtras } from './note-extras.ts';
import { createPagePicker, type PagePicker } from './page-picker.ts';
import {
  capturePlaceholder,
  captureProblem,
  noteTarget,
  saveCapture,
  type CaptureKind,
  type CaptureStorage,
} from './save-capture.ts';

export interface CaptureBoxOptions {
  api: Pick<AriadneBridge, 'call'>;
  /** The box's one line of text. */
  input: HTMLInputElement;
  /** The task words read from it. */
  chips: TaskWordChips;
  /** Where captures are noted and the last place a note went. */
  storage: CaptureStorage;
  kind(): CaptureKind;
  /** Pictures and the web page go with notes: makes the capture a note. */
  toNote(): void;
  /** A picture could not be added, in words for the user. */
  onError(message: string): void;
  /** The note's place, pictures or web page changed. */
  onChange?(): void;
  /** Projects, to name the project of a page `>` lists. */
  projects(): readonly { id: string; name: string }[];
}

/** How a save went: nothing to save, refused before asking, or saved. */
type SaveOutcome =
  | { outcome: 'empty' }
  | { outcome: 'refused'; message: string }
  | {
      outcome: 'saved';
      kind: CaptureKind;
      /** The page a note went to. */
      page?: { pageId: string; title: string } | undefined;
    };

export interface CaptureBox {
  /** The note's place, pictures and web page, as chips. */
  readonly extras: NoteExtras;
  /** The list of pages `>` opens. */
  readonly picker: PagePicker;
  /** Shows the kind and the note's place in the empty box. */
  showKind(): void;
  /** Saves what the box holds; throws when the host refuses it. */
  save(pageSelection?: string): Promise<SaveOutcome>;
  /** Empties the box after a save or a cancel; the note's place stays. */
  clear(): void;
}

/**
 * What quick capture and Home's capture box share beside their own
 * layout: `>` picks a page for a note, `#Name` its project, a pasted
 * picture or Ctrl+L's web page goes with it, and saving reads all that.
 */
export function createCaptureBox(options: CaptureBoxOptions): CaptureBox {
  const { api, input, chips, storage, kind } = options;
  const showKind = () => {
    input.placeholder = capturePlaceholder(kind(), extras.target);
    extras.element.dataset.kind = kind();
  };
  const extras = createNoteExtras({
    api,
    input,
    onChange: () => {
      showKind();
      options.onChange?.();
    },
    onError: options.onError,
  });
  const picker = createPagePicker({
    input,
    loadPages: () => api.call('pages.list'),
    projectName: (id) => options.projects().find((p) => p.id === id)?.name,
    preferred: () => [extras.target?.kind === 'page' ? extras.target.id : ''],
    enabled: () => kind() === 'note',
    onPick: ({ id, title }) => {
      extras.target = { kind: 'page', id, name: title };
    },
  });

  // Ahead of the box's own keys: the list takes Enter, Tab and Escape.
  input.addEventListener('keydown', (event) => {
    const webPage =
      event.key.toLowerCase() === 'l' &&
      (event.ctrlKey || event.metaKey) &&
      !event.altKey;
    if (webPage && extras.toggleWebPage()) {
      if (kind() === 'task') options.toNote();
    } else if (!picker.key(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  });
  input.addEventListener('paste', (event) => {
    if (extras.paste(event) && kind() === 'task') options.toNote();
  });

  return {
    extras,
    picker,
    showKind,
    async save(pageSelection) {
      const read = chips.read();
      const text = read.title;
      const savedKind = kind();
      if (!text && (savedKind === 'task' || !extras.filled))
        return { outcome: 'empty' };
      const problem = captureProblem(savedKind, text);
      if (problem) return { outcome: 'refused', message: problem };
      const note = savedKind === 'note' ? await extras.read() : {};
      const target = noteTarget(read, extras.target);
      const capture = {
        kind: savedKind,
        text,
        fields: read.fields,
        target,
        pageSelection,
      };
      const page = await saveCapture(api, { ...capture, ...note }, storage);
      // The next note goes where this one went.
      if (savedKind === 'note' && !pageSelection) extras.target = target;
      return { outcome: 'saved', kind: savedKind, page };
    },
    clear() {
      input.value = '';
      chips.reset();
      extras.clear();
      picker.reset();
    },
  };
}
