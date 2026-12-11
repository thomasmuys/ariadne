import { button, el } from '../dom.ts';

export interface SuggestionPanelOptions {
  replace(): void;
  insertBelow(): void;
  tryAgain(): void;
  discard(): void;
  /** Stops the suggestion on its way. */
  stop(): void;
  /** Asks for the suggestion to change as `instruction` says. */
  refine(instruction: string): void;
}

export interface SuggestionPanel {
  readonly element: HTMLElement;
  /** Shows that `title` is being written, with nothing yet. */
  writing(title: string): void;
  /** Shows the suggestion so far. */
  progress(preview: Node): void;
  /**
   * Shows the whole suggestion and what can be done with it; Replace only
   * while the text it is for is still there, and why not when it is gone.
   */
  ready(preview: Node, canReplace: boolean): void;
  /** Says why there is no suggestion. */
  failed(message: string): void;
  hide(): void;
  /** Focuses the panel's main control. */
  focus(): void;
}

/** What the preview never shows: frames and scripts from a suggestion. */
const LEFT_OUT = 'iframe, object, embed, script, style';

/**
 * The assistant's suggestion under the selected text (docs/design.md, Menu
 * and popover): what it is doing, the suggestion as the page would show it,
 * and Replace, Insert below, Try again and Discard, with a field to ask
 * for a change to it. Nothing in the page changes until one is pressed.
 */
export function createSuggestionPanel(
  options: SuggestionPanelOptions,
): SuggestionPanel {
  const status = el('span', { className: 'ask-ai-status' });
  const stop = button('Stop', () => options.stop(), {
    className: 'quiet small',
    title: 'Stop writing (Esc discards)',
  });
  const head = el('div', { className: 'ask-ai-head' }, status, stop);
  const preview = el('div', { className: 'page-editor ask-ai-preview' });
  preview.setAttribute('aria-label', 'Suggestion');
  preview.setAttribute('role', 'region');
  // Links in the preview are only shown: the page gets them on Replace.
  preview.addEventListener('click', (event) => event.preventDefault());
  const problem = el('p', { className: 'ask-ai-problem', hidden: true });
  problem.setAttribute('role', 'alert');

  const { refine, refineField } = refineForm(options);
  const { actions, replace, insertBelow, tryAgain, discard } =
    actionButtons(options);
  // Read out once a suggestion is done, not word by word as it streams.
  const announcer = el('p', { className: 'visually-hidden' });
  announcer.setAttribute('aria-live', 'polite');

  const element = el(
    'div',
    { className: 'menu ask-ai-panel', hidden: true },
    head,
    preview,
    problem,
    refine,
    actions,
    announcer,
  );
  element.setAttribute('role', 'dialog');
  element.setAttribute('aria-label', "Assistant's suggestion");
  element.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    options.discard();
  });

  /** Shows `node` as the preview, without frames or scripts. */
  function show(node: Node): void {
    preview.replaceChildren(node);
    for (const part of preview.querySelectorAll(LEFT_OUT)) part.remove();
    for (const link of preview.querySelectorAll('a')) link.tabIndex = -1;
    preview.hidden = !preview.textContent && !preview.querySelector('img');
  }

  /** Lays out one state: which parts show and which buttons. */
  function lay(state: 'writing' | 'ready' | 'failed', canReplace = false) {
    const hadFocus = element.contains(document.activeElement);
    stop.hidden = state !== 'writing';
    problem.hidden = state !== 'failed';
    refine.hidden = state !== 'ready';
    replace.hidden = state !== 'ready' || !canReplace;
    insertBelow.hidden = state !== 'ready';
    tryAgain.hidden = state === 'writing';
    element.hidden = false;
    // The button that had focus may have gone (Stop): keep it in the panel.
    const active = document.activeElement;
    if (hadFocus && (!element.contains(active) || active?.closest('[hidden]')))
      focus();
  }

  function focus(): void {
    const first = [stop, replace, insertBelow, tryAgain, discard].find(
      (control) => !control.hidden,
    );
    first?.focus();
  }

  return {
    element,
    writing(title) {
      status.textContent = `Writing: ${title}`;
      preview.replaceChildren();
      preview.hidden = true;
      announcer.textContent = '';
      lay('writing');
    },
    progress: show,
    ready(node, canReplace) {
      status.textContent = 'Suggestion';
      show(node);
      lay('ready', canReplace);
      // Without the text, only Insert below is left: say so on screen (the
      // alert reads it out too).
      announcer.textContent = canReplace
        ? 'Suggestion ready. Replace, insert below, try again or discard.'
        : '';
      problem.textContent = canReplace
        ? ''
        : 'The selected text is gone. Insert the suggestion below instead.';
      problem.hidden = canReplace;
    },
    failed(message) {
      status.textContent = 'No suggestion';
      problem.textContent = message;
      lay('failed');
    },
    hide() {
      element.hidden = true;
      refineField.value = '';
    },
    focus,
  };
}

/** The field that asks for a change to the suggestion. */
function refineForm(options: SuggestionPanelOptions): {
  refine: HTMLFormElement;
  refineField: HTMLInputElement;
} {
  const refineField = el('input', {
    className: 'field',
    type: 'text',
    placeholder: 'Tell the AI what to change…',
    autocomplete: 'off',
    spellcheck: true,
  });
  refineField.setAttribute('aria-label', 'Tell the AI what to change');
  const refine = el('form', { className: 'ask-ai-refine' }, refineField);
  refine.addEventListener('submit', (event) => {
    event.preventDefault();
    const instruction = refineField.value.trim();
    if (!instruction) return;
    refineField.value = '';
    options.refine(instruction);
  });
  return { refine, refineField };
}

/** Replace, Insert below, Try again and Discard, in their row. */
function actionButtons(options: SuggestionPanelOptions) {
  const replace = button('Replace', () => options.replace(), {
    className: 'primary small',
    title: 'Replace the selected text with the suggestion',
  });
  const insertBelow = button('Insert below', () => options.insertBelow(), {
    className: 'small',
    title: 'Keep the selected text and add the suggestion after it',
  });
  const tryAgain = button('Try again', () => options.tryAgain(), {
    className: 'small',
  });
  const discard = button('Discard', () => options.discard(), {
    className: 'quiet small',
    title: 'Discard (Esc)',
  });
  const actions = el(
    'div',
    { className: 'ask-ai-actions' },
    replace,
    insertBelow,
    tryAgain,
    discard,
  );
  return { actions, replace, insertBelow, tryAgain, discard };
}
