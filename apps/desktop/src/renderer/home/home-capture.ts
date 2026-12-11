import type { Project } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { pageName } from '../browser/clip-targets.ts';
import { createCaptureBox } from '../capture/capture-box.ts';
import { rememberedTarget } from '../capture/capture-target.ts';
import type { CaptureKind, CaptureStorage } from '../capture/save-capture.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { createTaskWordChips } from '../task-words/task-word-chips.ts';

export interface HomeCaptureOptions {
  api: Pick<AriadneBridge, 'call'>;
  /** Where a capture is noted, for the first-start guide, and where notes went. */
  storage: CaptureStorage;
  /** Opens the page a note went to. */
  openPage(id: string): void;
  /** After a save: a new task should show in the lists that hold tasks. */
  saved(kind: CaptureKind): void;
  /** Projects a task's `#Name` can pick. */
  projects(): readonly Project[];
  now(): Date;
}

export interface HomeCapture {
  readonly element: HTMLElement;
}

/** The line under the box saying how a save went, with Open for a note's page. */
function createSaidLine(openPage: (id: string) => void) {
  const text = el('p', { className: 'home-capture-status hint' });
  text.setAttribute('role', 'status');
  let page: string | undefined;
  const open = button('Open', () => {
    if (page) openPage(page);
  });
  open.className = 'quiet small';
  open.hidden = true;
  return {
    element: el('div', { className: 'home-capture-said' }, text, open),
    say(words: string, pageId?: string) {
      text.textContent = words;
      page = pageId;
      open.hidden = !pageId;
    },
    get said() {
      return text.textContent;
    },
  };
}

/**
 * Home's capture box: one line that Enter saves as a task or as a note,
 * like quick capture: a note goes to the Inbox, a page picked with `>` or
 * a project named with `#`, and pasted pictures go with it. Tab is left
 * alone here, since it moves focus in the main window; the kind is two
 * toggle buttons instead. The text stays when saving fails, so nothing
 * typed is lost.
 */
export function createHomeCapture({
  api,
  storage,
  saved,
  projects,
  now,
  openPage,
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
  const said = createSaidLine(openPage);
  const form = el('form', { className: 'home-capture' }, kinds, input, add);
  form.setAttribute('aria-label', 'Capture');
  const chips = createTaskWordChips({
    input,
    projects,
    isTask: () => kind === 'task',
    now,
  });
  const box = createCaptureBox({
    api,
    input,
    chips,
    storage,
    kind: () => kind,
    toNote: () => setKind('note'),
    onError: (message) => said.say(message),
    projects,
  });
  box.extras.target = rememberedTarget(storage);
  // Quick capture may have sent a note elsewhere meanwhile.
  input.addEventListener('focus', () => {
    if (!input.value && !box.extras.filled)
      box.extras.target = rememberedTarget(storage);
  });
  const element = el(
    'div',
    {},
    el('div', { className: 'home-capture-box' }, form, box.picker.element),
    chips.element,
    box.extras.element,
    said.element,
  );

  function setKind(next: CaptureKind): void {
    kind = next;
    for (const toggle of toggles) {
      toggle.setAttribute('aria-pressed', String(toggle.dataset.kind === kind));
    }
    box.showKind();
    box.picker.close();
    chips.update();
  }

  async function save(): Promise<void> {
    if (saving) return;
    saving = true;
    input.readOnly = true;
    form.setAttribute('aria-busy', 'true');
    add.textContent = 'Adding…';
    try {
      const outcome = await box.save();
      if (outcome.outcome === 'refused') said.say(outcome.message);
      if (outcome.outcome !== 'saved') return;
      box.clear();
      const { page } = outcome;
      if (page)
        said.say(`Note added to “${pageName(page.title)}”.`, page.pageId);
      else said.say('Task added.');
      saved(outcome.kind);
    } catch (error) {
      said.say(`Not saved: ${errorText(error)}`);
    } finally {
      saving = false;
      input.readOnly = false;
      form.removeAttribute('aria-busy');
      add.textContent = 'Add';
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void save();
  });
  input.addEventListener('input', () => {
    if (said.said) said.say('');
  });
  setKind('task');
  return { element };
}
