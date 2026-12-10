import type { Editor } from '@ariadne/editor';
import { el } from '../dom.ts';
import { didAction } from '../tips/actions.ts';
import { createControls, type SelectionAction } from './controls.ts';
import { editorKeyAction, listenToolbarKeys, rowControls } from './keys.ts';
import { placeOver } from './placing.ts';

export type { SelectionAction } from './controls.ts';

export interface FormatBar {
  /**
   * Shows the bar above text selected in `editor` while it has focus, with
   * `actions` (Make task, Comment) after the formatting. Stops with the
   * editor.
   */
  watch(editor: Editor, actions?: readonly SelectionAction[]): void;
  /** Hides the bar until the selection changes again. */
  hide(): void;
}

/** Room between the selection and the bar, and the window's edge. */
const GAP = 6;

/** Whether `editor` has text selected, not only a cursor or a block. */
function hasText(editor: Editor): boolean {
  const { from, to } = editor.state.selection;
  return editor.state.doc.textBetween(from, to, ' ', ' ').trim() !== '';
}

/** Whether the focus is in the editor or the bar. */
function focusInside(bar: HTMLElement, editor: Editor): boolean {
  const active = document.activeElement;
  return editor.isFocused || (active !== null && bar.contains(active));
}

/** The bar, hidden, at the end of the window's page. */
function barElement(row: HTMLElement, linkForm: HTMLElement): HTMLElement {
  const bar = el(
    'div',
    { className: 'format-bar menu', hidden: true },
    row,
    linkForm,
  );
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Format');
  document.body.append(bar);
  return bar;
}

/**
 * The toolbar over selected text (docs/design.md, Menu and popover): marks,
 * Link with its address field, Turn into and the editor's own actions. Alt+F10
 * moves into it from the editor, the arrow keys move along it, and Escape goes
 * back to the text with the selection kept.
 */
export function createFormatBar(mac: boolean): FormatBar {
  let editor: Editor | undefined;
  /** The actions of each editor watched, for when it shows the bar. */
  const actionsOf = new WeakMap<Editor, readonly SelectionAction[]>();
  let mode: 'buttons' | 'link' = 'buttons';

  const controls = createControls({
    editor: () => editor,
    openLink: () => openLink(),
    backToEditor: () => backToEditor(),
    mac,
  });
  const bar = barElement(controls.row, controls.linkForm);
  const showRow = (row: boolean) => {
    controls.row.hidden = !row;
    controls.linkForm.hidden = row;
  };

  // Layout moves without an edit too: an image loads, a toggle folds.
  const resized = new ResizeObserver(() => place());

  function hide(): void {
    if (bar.hidden) return;
    bar.hidden = true;
    mode = 'buttons';
    showRow(true);
    resized.disconnect();
  }

  function place(): void {
    if (!editor || bar.hidden) return;
    // Once the selection scrolls out of view, the bar goes with it.
    if (!placeOver(bar, editor, GAP) && mode === 'buttons') hide();
  }

  /** Shows, moves or hides the bar for `current`'s selection and focus. */
  function update(current: Editor): void {
    if (current.isDestroyed || !current.isEditable) {
      if (editor === current) hide();
      return;
    }
    // A link being typed keeps the bar however the editor changes.
    if (mode === 'link' && editor === current) return place();
    if (!hasText(current)) {
      if (editor === current) hide();
      return;
    }
    if (editor !== current || bar.hidden) {
      // Losing focus hides it later (`leftBar`): while focus moves, nothing
      // has it yet.
      if (!current.isFocused) return;
      editor = current;
      controls.setActions(actionsOf.get(current) ?? []);
      bar.hidden = false;
      resized.observe(current.view.dom);
    }
    controls.refresh(current);
    place();
  }

  function openLink(): void {
    const current = editor;
    if (!current) return;
    mode = 'link';
    controls.fillLink(current);
    showRow(false);
    bar.hidden = false;
    place();
    controls.linkInput.focus();
  }

  function backToEditor(): void {
    const current = editor;
    mode = 'buttons';
    showRow(true);
    if (!current || current.isDestroyed) return hide();
    // At once, unlike `commands.focus()`, which waits a frame: the bar's
    // `focusout` would find the focus nowhere and hide it in between.
    current.view.focus();
    update(current);
  }

  /** Hides the bar once the focus has left both it and the editor. */
  function leftBar(): void {
    // Switching to another app leaves everything as it was.
    if (!document.hasFocus()) return;
    const current = editor;
    if (current && !focusInside(bar, current)) hide();
  }

  bar.addEventListener('focusout', () => setTimeout(leftBar));
  listenToolbarKeys(bar, controls.row, {
    inRow: () => mode === 'buttons',
    leave: backToEditor,
  });

  /** Keys the editor passes to the bar: Alt+F10 and the link key. */
  function editorKey(current: Editor, event: KeyboardEvent): void {
    const action = editorKeyAction(event, mac);
    if (action === 'format') didAction('format-key-used');
    if (action === 'toolbar' && !bar.hidden && editor === current) {
      event.preventDefault();
      rowControls(controls.row)[0]?.focus();
    }
    if (action !== 'link') return;
    event.preventDefault();
    if (!hasText(current) && !current.isActive('link')) return;
    didAction('format-key-used');
    if (editor !== current) controls.setActions(actionsOf.get(current) ?? []);
    editor = current;
    openLink();
  }

  window.addEventListener('scroll', () => place(), {
    capture: true,
    passive: true,
  });
  window.addEventListener('resize', () => place());

  return {
    watch(current, actions = []) {
      actionsOf.set(current, actions);
      const onChange = () => update(current);
      current.on('selectionUpdate', onChange);
      current.on('transaction', onChange);
      current.on('focus', onChange);
      current.on('blur', () =>
        setTimeout(() => {
          if (editor === current) leftBar();
        }),
      );
      current.on('destroy', () => {
        if (editor !== current) return;
        hide();
        editor = undefined;
      });
      current.view.dom.addEventListener('keydown', (event) =>
        editorKey(current, event),
      );
    },
    hide,
  };
}
