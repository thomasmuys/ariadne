import { nextAfter, stepFrom } from '../state/rows.ts';
import type { ItemPane } from './item-pane.ts';
import type { ListPane } from './list-pane.ts';

/** Whether the window is narrow enough to show the list or the item. */
export const narrow = () => window.matchMedia('(width < 900px)').matches;

export interface Selection {
  /** The item the pane shows, if any. */
  readonly key: string | undefined;
  /** Forgets the chosen item when it is no longer listed. */
  keepIn(keys: readonly string[]): void;
  /** Shows `key` in the pane; `focus` says where the keyboard goes. */
  choose(key: string, focus: 'row' | 'pane' | 'none'): void;
  /**
   * The chosen item left: the next one in `before` that is still listed
   * takes its place, with the keyboard if it was in the view.
   */
  moveOn(before: readonly string[]): void;
  /** In a narrow window: back from the item to the list. */
  showList(): void;
  /** J and K: the next or previous item. */
  step(by: 1 | -1): boolean;
  /** Escape: from the item back to its row. */
  back(): boolean;
  /** Where the keyboard goes when the view opens. */
  focus(): void;
}

export interface SelectionOptions {
  root: HTMLElement;
  list: ListPane;
  pane: ItemPane;
  /** The view's title, where the keyboard goes with nothing to show. */
  title: HTMLElement;
  /** The empty state's button, when nothing waits. */
  emptyButton(): HTMLElement | undefined;
  /** The items listed, top to bottom. */
  keys(): string[];
  /** The user looked at it: it is read. */
  markRead(key: string): void;
  render(): void;
}

/**
 * Which item the pane shows and where the keyboard is: on its row, or in
 * the item, which takes the list's place in a narrow window
 * (`data-showing` on the view). When the chosen item leaves, the next one
 * takes its place, never the page body.
 */
export function createSelection(options: SelectionOptions): Selection {
  const { root, list, pane } = options;
  let selected: string | undefined;

  function focusChosen(listFocused: boolean): void {
    if (selected === undefined) {
      (options.emptyButton() ?? options.title).focus();
      return;
    }
    if (listFocused || root.dataset.showing !== 'item') list.focusRow(selected);
    else pane.focus();
  }

  function choose(key: string, focus: 'row' | 'pane' | 'none'): void {
    selected = key;
    options.markRead(key);
    // Only a narrow window swaps the list for the item; a wide one that
    // narrows later then shows the list, where the keyboard is.
    root.dataset.showing = narrow() ? 'item' : 'list';
    options.render();
    if (focus === 'row') list.focusRow(key);
    else if (focus === 'pane') pane.focus();
  }

  function showList(): void {
    root.dataset.showing = 'list';
    if (selected === undefined || !list.focusRow(selected))
      options.title.focus();
  }

  return {
    get key() {
      return selected;
    },
    keepIn(keys) {
      if (selected !== undefined && !keys.includes(selected))
        selected = undefined;
    },
    choose,
    moveOn(before) {
      if (selected === undefined) return;
      const after = options.keys();
      if (after.includes(selected)) return;
      // A pressed button turns off while its answer is on its way, which
      // drops focus to the page: that counts as focus in the view.
      const focused = document.activeElement;
      const hadFocus =
        focused === null || focused === document.body || root.contains(focused);
      const listFocused = list.hasFocus();
      selected = nextAfter(before, selected, after);
      if (selected !== undefined) options.markRead(selected);
      options.render();
      if (hadFocus) focusChosen(listFocused);
    },
    showList,
    step(by) {
      const next = stepFrom(options.keys(), list.focusedKey() ?? selected, by);
      if (next === undefined) return false;
      const inItem = root.dataset.showing === 'item' && !list.hasFocus();
      choose(next, inItem && narrow() ? 'pane' : 'row');
      return true;
    },
    back() {
      if (root.dataset.showing === 'item' && narrow()) {
        showList();
        return true;
      }
      if (selected === undefined || list.hasFocus()) return false;
      return list.focusRow(selected);
    },
    focus() {
      if (selected === undefined || !list.focusRow(selected))
        options.title.focus();
    },
  };
}
