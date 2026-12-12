import {
  localDay,
  type Project,
  type ShortcutTarget,
  type Task,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { pageName } from '../browser/clip-targets.ts';
import { createCaptureBox } from '../capture/capture-box.ts';
import { rememberedTarget } from '../capture/capture-target.ts';
import type { CaptureKind, CaptureStorage } from '../capture/save-capture.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { latestAnswer } from '../latest-answer.ts';
import { dueText } from '../tasks/task-fields.ts';
import { createTaskWordChips } from '../task-words/task-word-chips.ts';

export interface HomeCaptureOptions {
  api: Pick<AriadneBridge, 'call'>;
  /** Where a capture is noted, for the first-start guide, and where notes went. */
  storage: CaptureStorage;
  open(target: ShortcutTarget): void;
  openUpcoming(projectId: string | null): void;
  undone(): void;
  /** After a save: a new task should show in the lists that hold tasks. */
  saved(kind: CaptureKind): void;
  /** Projects a task's `#Name` can pick. */
  projects(): readonly Project[];
  now(): Date;
}

export interface HomeCapture {
  readonly element: HTMLElement;
  hide(): void;
}

function captureLink(label: string, open: () => void) {
  return button(label, open, { role: 'link', className: 'quiet' });
}

/** The line under the box, with actions for just the most recent capture. */
function createSaidLine(options: HomeCaptureOptions, input: HTMLInputElement) {
  const text = el('p', { className: 'home-capture-status hint' });
  text.setAttribute('role', 'status');
  const element = el('div', { className: 'home-capture-said' }, text);
  let undo: HTMLButtonElement | undefined;

  function say(words: string, pageId?: string) {
    undo = undefined;
    text.nextElementSibling?.remove();
    text.textContent = words;
    if (pageId) {
      element.append(
        button('Open', () => options.open({ kind: 'page', id: pageId }), {
          className: 'quiet small',
        }),
      );
    }
  }

  function added({ id, key, title, dueDate, projectId }: Task) {
    say('');
    const link = captureLink(key, () => options.open({ kind: 'task', id }));
    link.title = title;
    link.classList.add('task-key');
    text.replaceChildren('Added ', link);
    const today = localDay(options.now());
    if (dueDate && dueDate > today) {
      const when = dueText(dueDate, today);
      text.append(
        `, due ${when === 'Tomorrow' ? 'tomorrow' : when}. See `,
        captureLink('Upcoming', () => options.openUpcoming(projectId)),
        '.',
      );
    }
    const problem = el('span');
    text.append(problem);
    const action = button('Undo', () => void undoAdd(), {
      className: 'quiet small',
    });
    undo = action;
    element.append(action);

    async function undoAdd() {
      if (undo !== action || action.ariaDisabled === 'true') return;
      action.ariaDisabled = 'true';
      action.textContent = 'Undoing…';
      problem.textContent = '';
      try {
        await options.api.call('tasks.delete', { id });
      } catch (error) {
        problem.textContent = ` Couldn’t undo: ${errorText(error)}`;
        action.textContent = 'Undo';
        action.ariaDisabled = 'false';
        return;
      }
      options.undone();
      if (undo !== action) return;
      if (element.contains(document.activeElement)) input.focus();
      say(`Moved ${key} to the trash.`);
    }
  }

  return {
    element,
    say,
    added,
    hide() {
      if (undo) say('');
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
export function createHomeCapture(options: HomeCaptureOptions): HomeCapture {
  const { api, storage, saved, projects, now } = options;
  const saves = latestAnswer();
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
  const said = createSaidLine(options, input);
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
    const request = saves.ask();
    saving = true;
    input.readOnly = true;
    form.setAttribute('aria-busy', 'true');
    add.textContent = 'Adding…';
    try {
      const outcome = await box.save();
      if (outcome.outcome === 'refused') said.say(outcome.message);
      if (outcome.outcome !== 'saved') return;
      box.clear();
      if (outcome.kind === 'note') {
        const { page } = outcome;
        said.say(`Note added to “${pageName(page.title)}”.`, page.pageId);
      } else if (!request.stale()) said.added(outcome.task);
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
    if (said.element.textContent) said.say('');
  });
  setKind('task');
  return {
    element,
    hide() {
      saves.drop();
      said.hide();
    },
  };
}
