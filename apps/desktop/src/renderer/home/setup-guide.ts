import { CAPTURED_KEY } from '../capture.ts';
import { button, el, keepingFocus } from '../dom.ts';
import { icon } from '../icons.ts';
import { holdWhilePressed } from '../press-guard.ts';
import { createSampleControl } from '../sample/sample-control.ts';
import { createSetupFacts, type SetupGuideApi } from './setup-facts.ts';
import {
  CLAUDE_SETUP_URL,
  setupProgress,
  setupSteps,
  type SetupAction,
  type SetupStep,
} from './setup-steps.ts';

/** Set once the guide is dismissed, or found done on a first look. */
export const SETUP_HIDDEN_KEY = 'ariadne:setup-guide-hidden';

export interface SetupGuideOptions {
  api: SetupGuideApi;
  /** Opens Projects, where projects are made and folders linked. */
  editProjects(): void;
  /** Opens a page: the sample content's Start here. */
  openPage(id: string): void;
  /** Where focus goes once the guide is hidden. */
  afterHide(): void;
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  onError(error: unknown): void;
}

export interface SetupGuide {
  readonly element: HTMLElement;
  /** Home opened: asks again how far the workspace is set up. */
  show(): void;
  hide(): void;
  /** Draws the steps again, after something here may have ticked one. */
  render(): void;
}

/** Text with `code` spans, as the steps write commands. */
function withCode(text: string): (Node | string)[] {
  return text
    .split('`')
    .map((part, i) => (i % 2 ? el('code', { textContent: part }) : part));
}

function stepRow(
  step: SetupStep,
  act: (does: SetupAction) => void,
  checking: boolean,
): HTMLLIElement {
  const state = step.done === undefined ? 'checking' : String(step.done);
  const status = step.done ? 'done' : step.done === false ? 'to do' : '';
  const title = el('span', { className: 'setup-title' }, step.title);
  const text = el(
    'div',
    { className: 'setup-text' },
    title,
    el('span', { className: 'visually-hidden', textContent: `, ${status}` }),
    el('p', { className: 'hint' }, ...withCode(step.detail)),
  );
  const mark = el('span', { className: 'setup-mark' });
  mark.setAttribute('aria-hidden', 'true');
  if (step.done) mark.append(icon('check'));
  const row = el('li', { className: 'setup-step' }, mark, text);
  row.dataset.done = state;
  if (step.action) {
    const { label, does } = step.action;
    const busy = checking && does === 'checkSignIn';
    const action = button(busy ? 'Checking…' : label, () => {
      if (!busy) act(does);
    });
    action.className = 'quiet small';
    action.dataset.focusKey = `setup:${step.id}`;
    if (busy) action.setAttribute('aria-disabled', 'true');
    row.append(action);
  }
  return row;
}

/**
 * The first-start guide at the top of Home: a short checklist that gets a
 * new workspace to a working setup. Each step ticks off from the real
 * state (Claude Code is asked whether it is signed in), and the guide can be
 * hidden for good. A workspace found fully set up on a first look never
 * shows it.
 */
export function createSetupGuide(options: SetupGuideOptions): SetupGuide {
  const { api, storage = localStorage } = options;
  const sample = createSampleControl({
    api,
    openStart: options.openPage,
    onError: options.onError,
  });
  const loader = createSetupFacts({
    api,
    storage,
    changed: () => render(),
    onError: options.onError,
  });
  sample.onChange(() => render());
  const { facts } = loader;
  let visible = false;
  /** Whether this window showed a step not done; then "all set" shows too. */
  let shownUndone = false;
  let drawn = '';

  const count = el('span', { className: 'hint setup-count' });
  const hideButton = button('Hide guide', () => dismiss(true), {
    className: 'quiet small',
  });
  const heading = el('h2', {
    id: 'setup-guide-title',
    textContent: 'Get started',
  });
  const list = el('ol', { className: 'setup-steps' });
  const element = el(
    'section',
    { className: 'home-section setup-guide', hidden: true },
    el('div', { className: 'setup-head' }, heading, count, hideButton),
    list,
    sample.element,
  );
  element.setAttribute('aria-labelledby', heading.id);
  const guard = holdWhilePressed(element, render);

  const isHidden = () => storage.getItem(SETUP_HIDDEN_KEY) !== null;

  function dismiss(byUser: boolean): void {
    storage.setItem(SETUP_HIDDEN_KEY, new Date().toISOString());
    const hadFocus = element.contains(document.activeElement);
    element.hidden = true;
    if (byUser || hadFocus) options.afterHide();
  }

  function act(does: SetupAction): void {
    if (does === 'projects') options.editProjects();
    else if (does === 'capture') api.openCapture();
    else if (does === 'checkSignIn') void loader.checkSignIn();
    else void api.openExternal(CLAUDE_SETUP_URL).catch(options.onError);
  }

  /** The step whose button had focus is done: go on to the next one. */
  function keepFocusIn(focusedRow: number): void {
    if (element.contains(document.activeElement)) return;
    const rows = [...list.children];
    const next = [...rows.slice(focusedRow), ...rows]
      .map((row) => row.querySelector('button'))
      .find((action) => action !== null);
    (next ?? hideButton).focus();
  }

  /** The sample's project, which is no project of the user's own. */
  function sampleProject(): string | null | undefined {
    return sample.content === undefined
      ? undefined
      : (sample.content?.projectId ?? null);
  }

  function render(): void {
    if (isHidden()) {
      // Hidden here or in another window.
      element.hidden = true;
      return;
    }
    if (!visible || guard.held()) return;
    loader.readCaptured();
    const steps = setupSteps(facts, sampleProject());
    const { done, known } = setupProgress(steps);
    if (known && done === steps.length && !shownUndone) {
      // Set up before the guide ever showed a gap: nothing to guide.
      dismiss(false);
      return;
    }
    if (steps.some((step) => step.done === false)) shownUndone = true;
    // Until a step is found undone, wait for every answer before showing.
    if (!shownUndone) return;
    // Only the Claude Code step's button shows a check on its way.
    const checking = loader.checking() && facts.signIn !== 'signedIn';
    const shown = JSON.stringify([steps, checking]);
    if (shown === drawn) return;
    drawn = shown;
    element.hidden = false;
    count.textContent =
      done === steps.length ? 'All set' : `${done} of ${steps.length} done`;
    const focusedRow = [...list.children].findIndex((row) =>
      row.contains(document.activeElement),
    );
    keepingFocus(element, () =>
      list.replaceChildren(
        ...steps.map((step) => stepRow(step, act, checking)),
      ),
    );
    if (focusedRow >= 0) keepFocusIn(focusedRow);
  }

  api.onHostEvent((event) => {
    if (visible && event.event === 'projects.changed')
      void loader.loadProjects();
  });
  // Captured or hidden in another window, which shares this storage.
  window.addEventListener('storage', (event) => {
    if (event.key === CAPTURED_KEY || event.key === SETUP_HIDDEN_KEY) render();
  });
  // Back from a terminal (signed in) or another app: look again.
  window.addEventListener('focus', () => {
    if (visible && !isHidden()) loader.refresh(true);
  });

  return {
    element,
    show() {
      if (isHidden()) return;
      visible = true;
      drawn = '';
      sample.refresh();
      loader.refresh();
      loader.loadShortcut();
    },
    hide() {
      visible = false;
    },
    render,
  };
}
