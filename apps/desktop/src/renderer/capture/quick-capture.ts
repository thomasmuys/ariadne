import { isArchived, type Project } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { latestAnswer } from '../latest-answer.ts';
import { readTaskWords } from '../task-words/read-task-words.ts';
import { createTaskWordChips } from '../task-words/task-word-chips.ts';
import { createCaptureBox } from './capture-box.ts';
import { rememberedTarget } from './capture-target.ts';
import type { CaptureKind, CaptureStorage } from './save-capture.ts';

const LABELS: Record<CaptureKind, string> = { note: 'Note', task: 'Task' };

/** What the hint says: how to make a note with task words a task, or the keys. */
type Hint = 'task-words' | 'web-page' | 'keys';

/** The hint's words, keys in `kbd`. */
function hintLine(hint: Hint): (Node | string)[] {
  const key = (name: string) => el('kbd', { textContent: name });
  if (hint === 'task-words')
    return [key('Tab'), ' makes it a task with its date or priority'];
  return [
    ...(hint === 'web-page' ? [key('Ctrl+L'), ' adds the page · '] : []),
    key('Enter'),
    ' saves · ',
    key('Tab'),
    ' note or task · ',
    key('>'),
    ' page · ',
    key('Esc'),
    ' closes',
  ];
}

/**
 * Quick capture's task words: the chips under the box, the projects
 * `#Name` picks (asked again each time the window shows) and the hint that
 * a note's words would set a task's fields.
 */
function createCaptureWords({
  api,
  input,
  hint,
  kind,
  webPageOffered,
}: {
  api: Pick<AriadneBridge, 'call'>;
  input: HTMLInputElement;
  hint: HTMLElement;
  kind: () => CaptureKind;
  webPageOffered: () => boolean;
}) {
  let projects: readonly Project[] = [];
  const projectLists = latestAnswer();
  let shownHint: Hint | undefined;
  const chips = createTaskWordChips({
    input,
    projects: () => projects,
    isTask: () => kind() === 'task',
  });
  hint.before(chips.element);

  /** In a note, says when Tab would read the words; else the keys. */
  const showHint = () => {
    const taskWords =
      kind() === 'note' &&
      readTaskWords(input.value, { projects, now: new Date() }).read.some(
        (word) => word.kind !== 'project',
      );
    const next: Hint = taskWords
      ? 'task-words'
      : webPageOffered()
        ? 'web-page'
        : 'keys';
    if (next === shownHint) return;
    shownHint = next;
    hint.replaceChildren(...hintLine(next));
  };
  input.addEventListener('input', showHint);
  const update = () => {
    chips.update();
    showHint();
  };
  return {
    chips,
    update,
    get projects() {
      return projects;
    },
    /** Says a save is under way in the hint, or goes back to the usual one. */
    busy(saving: boolean) {
      shownHint = undefined;
      if (saving) hint.replaceChildren('Saving…');
      else showHint();
    },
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

/** The quick capture window's parts. */
function captureDom(root: HTMLElement) {
  const kindButton = el('button', {
    type: 'button',
    className: 'capture-kind',
    title: 'Switch between note and task (Tab)',
  });
  const input = el('input', {
    className: 'capture-text',
    spellcheck: true,
    maxLength: 10_000,
  });
  input.setAttribute('aria-label', 'Capture');
  const form = el('form', { className: 'capture' }, kindButton, input);
  form.setAttribute('autocomplete', 'off');
  const hint = el('p', { className: 'capture-hint' });
  const errorLine = el('p', { className: 'capture-error', hidden: true });
  errorLine.setAttribute('role', 'alert');
  root.replaceChildren(form, hint, errorLine);
  return { form, kindButton, input, hint, errorLine };
}

/**
 * Quick capture's own keys in the box: Tab switches the kind, Shift+Tab
 * reaches the chips (Escape there comes back), Escape closes.
 */
function listenToKeys(
  root: HTMLElement,
  input: HTMLInputElement,
  on: { switchKind(): void; cancel(): void },
): void {
  input.addEventListener('keydown', (event) => {
    const firstChip = root.querySelector<HTMLButtonElement>(
      '.capture-extras:not([data-kind="task"]) button, .task-word-chips button',
    );
    if (event.key === 'Tab' && event.shiftKey && firstChip) {
      event.preventDefault();
      firstChip.focus();
    } else if (event.key === 'Tab') {
      event.preventDefault();
      on.switchKind();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      on.cancel();
    }
  });
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.target === input) return;
    event.preventDefault();
    input.focus();
  });
}

/**
 * The quick capture box: one line of text, Enter saves it as a note in the
 * Inbox, Tab switches to a task first, Escape closes. A task's words can
 * set its due date, reminder, project and priority, shown as chips in place
 * of the hint. A note goes to the Inbox, a page picked with `>` or a
 * project named with `#`, and can carry pasted pictures and the web page
 * that was in front. The text stays when saving fails, so nothing typed is
 * lost.
 */
export function createCapture(
  root: HTMLElement,
  api: Pick<AriadneBridge, 'call' | 'closeCapture' | 'captureWebPage'>,
  storage: CaptureStorage = localStorage,
) {
  const { form, kindButton, input, hint, errorLine } = captureDom(root);
  let kind: CaptureKind = 'note';
  let saving = false;
  const webPages = latestAnswer();
  const words = createCaptureWords({
    api,
    input,
    hint,
    kind: () => kind,
    webPageOffered: () => box.extras.webPageOffered,
  });
  const showError = (message: string | null) => {
    errorLine.textContent = message ?? '';
    errorLine.hidden = message === null;
  };
  const box = createCaptureBox({
    api,
    input,
    chips: words.chips,
    storage,
    kind: () => kind,
    toNote: () => setKind('note'),
    onError: showError,
    onChange: () => words.update(),
    projects: () => words.projects,
  });
  form.after(box.picker.element, box.extras.element);

  function setKind(next: CaptureKind): void {
    kind = next;
    kindButton.textContent = LABELS[kind];
    kindButton.dataset.kind = kind;
    box.showKind();
    box.picker.close();
    words.update();
  }
  const reset = () => {
    webPages.drop();
    box.clear();
    setKind('note');
    showError(null);
  };
  const close = () => api.closeCapture();

  const save = async (pageSelection?: string) => {
    if (saving) return;
    saving = true;
    input.readOnly = true;
    form.setAttribute('aria-busy', 'true');
    words.busy(true);
    showError(null);
    try {
      const saved = await box.save(pageSelection);
      if (saved.outcome === 'refused') showError(saved.message);
      else if (saved.outcome === 'saved') {
        reset();
        close();
      }
    } catch (error) {
      showError(`Not saved: ${errorText(error)}`);
    } finally {
      saving = false;
      input.readOnly = false;
      form.removeAttribute('aria-busy');
      words.busy(false);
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
  listenToKeys(root, input, {
    switchKind: () => setKind(kind === 'note' ? 'task' : 'note'),
    cancel: () => {
      // A deliberate cancel: start empty next time.
      if (!saving) reset();
      close();
    },
  });
  setKind('note');

  /** Offers the web page that was in front when the window opened. */
  async function offerWebPage(): Promise<void> {
    const asked = webPages.ask();
    const page = await api.captureWebPage().catch(() => null);
    if (asked.stale()) return;
    box.extras.offer(page, save);
  }

  return {
    /**
     * Called each time the window shows: puts the cursor at the end of the
     * box, so the first keystroke never replaces text kept from before.
     */
    focus() {
      input.focus();
      const end = input.value.length;
      input.setSelectionRange(end, end);
      // Another window may have sent a note elsewhere meanwhile.
      if (!input.value && !box.extras.filled)
        box.extras.target = rememberedTarget(storage);
      box.picker.reset();
      // Projects may have changed while the window was hidden.
      void words.loadProjects();
      void offerWebPage();
    },
    get kind() {
      return kind;
    },
  };
}
