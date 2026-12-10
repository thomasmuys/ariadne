import {
  findStatus,
  findStep,
  keyLabel,
  MAX_FIND_LENGTH,
  replaceAllMatches,
  replaceMatch,
  selectFindMatch,
  setFindQuery,
  type Editor,
} from '@ariadne/editor';
import { el } from '../dom.ts';
import { iconButton } from '../icons.ts';
import { findCountText, findKeyAction, replaceKey } from './find-keys.ts';

export interface PageFind {
  /**
   * Lets Ctrl+F and Ctrl+H find and replace in `editor` (a page or a task
   * description) while the focus is in it or around it, until it is
   * destroyed.
   */
  watch(editor: Editor): void;
  /** Whether the bar is open. */
  readonly open: boolean;
}

function findField(label: string): HTMLInputElement {
  const field = el('input', {
    type: 'text',
    className: 'field page-find-field',
    placeholder: label,
    maxLength: MAX_FIND_LENGTH,
  });
  field.setAttribute('aria-label', label);
  field.spellcheck = false;
  field.autocomplete = 'off';
  return field;
}

/** Marks a button unusable, keeping its focus (docs/lessons.md). */
function setUsable(control: HTMLButtonElement, usable: boolean): void {
  control.setAttribute('aria-disabled', String(!usable));
}

const usable = (control: HTMLButtonElement) =>
  control.getAttribute('aria-disabled') !== 'true';

/** Short selected text, on one line, to find when the bar opens. */
function selectedText(editor: Editor): string | undefined {
  const { from, to, empty } = editor.state.selection;
  if (empty) return undefined;
  // A chip or line break can't be typed into the find field.
  const text = editor.state.doc.textBetween(from, to, '\n', '\n');
  return text.includes('\n') || text.length > MAX_FIND_LENGTH
    ? undefined
    : text;
}

/** The bar's controls, before any of them does anything. */
function barControls(mac: boolean) {
  const find = findField('Find in page');
  const replace = findField('Replace with');
  const count = el('span', { className: 'page-find-count' });
  count.setAttribute('role', 'status');
  const previous = iconButton('chevronUp', 'Previous match', 'Shift+Enter');
  const next = iconButton('chevronDown', 'Next match', 'Enter');
  const done = iconButton('close', 'Close find', 'Esc');
  const showReplace = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: 'Replace',
    title: `Replace (${keyLabel(replaceKey(mac))})`,
  });
  showReplace.setAttribute('aria-expanded', 'false');
  const replaceOne = el('button', {
    type: 'button',
    className: 'small',
    textContent: 'Replace',
    title: 'Replace this match (Enter)',
  });
  const replaceAll = el('button', {
    type: 'button',
    className: 'small',
    textContent: 'Replace all',
    title: `Replace every match (${keyLabel('Mod-Alt-Enter')})`,
  });
  const replaceRow = el(
    'div',
    { className: 'page-find-row', hidden: true },
    replace,
    replaceOne,
    replaceAll,
  );
  const bar = el(
    'div',
    { className: 'page-find-bar menu' },
    el(
      'div',
      { className: 'page-find-row' },
      find,
      count,
      previous,
      next,
      showReplace,
      done,
    ),
    replaceRow,
  );
  bar.setAttribute('role', 'search');
  bar.setAttribute('aria-label', 'Find in page');
  // Sticks to the top of the view as the page scrolls, over the text.
  const root = el('div', { className: 'page-find', hidden: true }, bar);
  return {
    root,
    find,
    replace,
    count,
    previous,
    next,
    done,
    showReplace,
    replaceOne,
    replaceAll,
    replaceRow,
  };
}

type Controls = ReturnType<typeof barControls>;

/** What the bar's fields, keys and buttons do. */
interface BarActions {
  search(): void;
  step(forward: boolean): void;
  close(): void;
  showReplace(): void;
  replaceCurrent(): void;
  replaceEvery(): void;
}

function wireControls(controls: Controls, mac: boolean, actions: BarActions) {
  const { find, replace, root } = controls;
  find.addEventListener('input', actions.search);
  find.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.altKey || event.isComposing) return;
    event.preventDefault();
    actions.step(!event.shiftKey);
  });
  replace.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    const all = (mac ? event.metaKey : event.ctrlKey) && event.altKey;
    if (all) actions.replaceEvery();
    else actions.replaceCurrent();
  });
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    actions.close();
  });
  controls.previous.addEventListener('click', () => actions.step(false));
  controls.next.addEventListener('click', () => actions.step(true));
  controls.done.addEventListener('click', actions.close);
  controls.showReplace.addEventListener('click', actions.showReplace);
  controls.replaceOne.addEventListener('click', actions.replaceCurrent);
  controls.replaceAll.addEventListener('click', actions.replaceEvery);
}

/**
 * The find bar of pages and task descriptions (Ctrl+F): a field, how many
 * matches, previous and next, and Replace (Ctrl+H) with Replace all, which
 * undo takes back in one step. Like the browser's find bar, Enter goes to the
 * next match and Escape closes it. One bar serves every editor: it moves to
 * the one it is opened in.
 */
export function createPageFind(mac: boolean): PageFind {
  const controls = barControls(mac);
  const { root, find, replace, count } = controls;
  /** The editor the bar finds in while it is open. */
  let editor: Editor | undefined;
  /** Said in place of the count until the find changes (Replaced 3). */
  let note: string | undefined;

  function draw(): void {
    if (!editor) return;
    const status = findStatus(editor);
    const said = note ?? findCountText(status);
    // The count is a live region: say it again only when it changes.
    if (count.textContent !== said) count.textContent = said;
    const some = status.matches > 0;
    setUsable(controls.previous, some);
    setUsable(controls.next, some);
    setUsable(controls.replaceOne, some && editor.isEditable);
    setUsable(controls.replaceAll, some && editor.isEditable);
  }

  function showReplace(shown: boolean): void {
    const can = shown && editor?.isEditable === true;
    controls.replaceRow.hidden = !can;
    controls.showReplace.hidden = can || editor?.isEditable !== true;
    controls.showReplace.setAttribute('aria-expanded', String(can));
  }

  function search(): void {
    if (!editor) return;
    note = undefined;
    setFindQuery(editor, find.value);
    draw();
  }

  function step(forward: boolean): void {
    if (!editor) return;
    note = undefined;
    findStep(editor, forward);
    draw();
  }

  function openIn(target: Editor, withReplace: boolean): void {
    if (editor !== target) {
      close(false);
      editor = target;
      target.view.dom.parentElement?.before(root);
    }
    const selected = selectedText(target);
    const wasOpen = !root.hidden;
    root.hidden = false;
    showReplace(withReplace || !controls.replaceRow.hidden);
    // As in other editors: selected text is what to find.
    if (selected) find.value = selected;
    if (selected || !wasOpen) search();
    const field = withReplace && !controls.replaceRow.hidden ? replace : find;
    field.focus();
    field.select();
  }

  /** Closes the bar; `focusText` selects the current match in the text. */
  function close(focusText: boolean): void {
    const was = editor;
    if (!was) return;
    editor = undefined;
    root.hidden = true;
    note = undefined;
    if (was.isDestroyed) return;
    if (focusText) selectFindMatch(was);
    setFindQuery(was, '');
    if (focusText) was.view.focus();
  }

  function replaceCurrent(): void {
    if (!editor || !usable(controls.replaceOne)) return;
    note = undefined;
    replaceMatch(editor, replace.value);
    draw();
  }

  function replaceEvery(): void {
    if (!editor || !usable(controls.replaceAll)) return;
    const replaced = replaceAllMatches(editor, replace.value);
    // A find stops counting at its cap, so a huge page can have more left.
    const left = findStatus(editor).matches;
    note = left ? `Replaced ${replaced}, ${left} left` : `Replaced ${replaced}`;
    draw();
  }

  wireControls(controls, mac, {
    search,
    step,
    close: () => close(true),
    showReplace: () => {
      if (editor) openIn(editor, true);
    },
    replaceCurrent,
    replaceEvery,
  });

  return {
    get open() {
      return !root.hidden;
    },
    watch(target) {
      // The page's title and header, or the task around a description.
      const mount = target.view.dom.parentElement;
      const scope = mount?.parentElement ?? target.view.dom;
      const onKey = (event: KeyboardEvent) => {
        if (event.defaultPrevented || target.isDestroyed) return;
        const action = findKeyAction(event, mac);
        if (!action) return;
        event.preventDefault();
        event.stopPropagation();
        openIn(target, action === 'replace');
      };
      scope.addEventListener('keydown', onKey);
      target.on('transaction', ({ transaction }) => {
        if (editor !== target) return;
        // An edit or an undo after Replace all: back to the count.
        if (transaction.docChanged) note = undefined;
        draw();
      });
      target.on('destroy', () => {
        scope.removeEventListener('keydown', onKey);
        if (editor === target) close(false);
      });
    },
  };
}
