/**
 * Pieces every view header shares (docs/design.md, Layout): a page's or
 * task's title that wraps but stays one line of text, and the save status.
 */

export type SaveState = 'saved' | 'pending' | 'saving' | 'failed';

const SAVE_LABELS: Record<SaveState, string> = {
  saved: 'Saved',
  pending: 'Editing…',
  saving: 'Saving…',
  failed: 'Not saved yet, will retry',
};

/** Shows a save state in a `.save-status` element: its dot and its word. */
export function showSaveState(element: HTMLElement, state: SaveState): void {
  element.dataset.state = state;
  element.textContent = SAVE_LABELS[state];
}

// Every line end a pasted title may carry (lessons: U+2028 and U+2029 too).
const LINE_BREAKS = /[\r\n\u2028\u2029]+/g;

/** A title with its line breaks turned into single spaces. */
export function oneLine(text: string): string {
  return text.replace(LINE_BREAKS, ' ');
}

/**
 * Makes a textarea a title field: it wraps onto more lines like text, but a
 * paste or drop can't put a line break in the title. Enter is left to the
 * caller, which moves on to the body. Runs before the caller's own `input`
 * listeners (capture listeners fire first on the target), so they only ever
 * see the cleaned title.
 */
export function keepOnOneLine(field: HTMLTextAreaElement): void {
  field.rows = 1;
  field.addEventListener(
    'input',
    () => {
      const clean = oneLine(field.value);
      if (clean === field.value) return;
      const caret = oneLine(field.value.slice(0, field.selectionStart)).length;
      field.value = clean;
      field.setSelectionRange(caret, caret);
    },
    { capture: true },
  );
}

/**
 * A view's header row: its title, an h1 that can take focus when the view
 * opens, and the view's quiet actions on the right.
 */
export function createViewHead(...actions: HTMLElement[]): {
  element: HTMLElement;
  title: HTMLHeadingElement;
} {
  const title = document.createElement('h1');
  title.className = 'view-title';
  title.tabIndex = -1;
  const element = document.createElement('header');
  element.className = 'view-head';
  element.append(title);
  if (actions.length > 0) {
    const group = document.createElement('div');
    group.className = 'view-actions';
    group.append(...actions);
    element.append(group);
  }
  return { element, title };
}

/** The row under a view's header: its layout switch and filters. */
export function createViewToolbar(...items: HTMLElement[]): HTMLElement {
  const toolbar = document.createElement('div');
  toolbar.className = 'view-toolbar';
  toolbar.append(...items);
  return toolbar;
}

/**
 * A side panel's header row (docs/design.md, Layout): its title in an h2,
 * which also names the panel, and a close button whose name and tooltip say
 * what it closes.
 */
export function createPanelHead(
  panel: HTMLElement,
  titleText: string,
  closeLabel: string,
  onClose: () => void,
): { element: HTMLElement; title: HTMLHeadingElement } {
  const title = document.createElement('h2');
  title.id = `${panel.id}-title`;
  title.className = 'panel-title';
  title.textContent = titleText;
  panel.setAttribute('aria-labelledby', title.id);
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'icon panel-close';
  close.textContent = '×';
  close.title = closeLabel;
  close.setAttribute('aria-label', closeLabel);
  close.addEventListener('click', () => onClose());
  const element = document.createElement('header');
  element.className = 'panel-head';
  element.append(title, close);
  return { element, title };
}
