import type { Editor, Range } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';

/** What the user is typing after a trigger such as `[[`, and where. */
export interface SuggestQuery {
  /** The text after the trigger. */
  query: string;
  /** From the trigger to the cursor: what a chosen item replaces. */
  range: Range;
  /** Where the trigger is on screen, to place a menu under it. */
  rect: { left: number; top: number; bottom: number };
}

/** A menu of choices that follows what is typed after a trigger. */
export interface SuggestMenu {
  /** Called as the query changes; undefined when it ends. */
  onQuery: (query: SuggestQuery | undefined) => void;
  /** Keys while the menu is open. Return true to stop the editor's own. */
  onKey: (event: KeyboardEvent) => boolean;
  /**
   * False while the menu shows nothing (no matches); Escape is then left
   * to the editor. Without it, the menu counts as shown.
   */
  shown?: () => boolean;
}

/** Finds the trigger and query that end at the cursor, if any. */
export type FindQuery = (
  textBefore: string,
  cursor: number,
) => { query: string; range: Range } | undefined;

interface MenuState {
  active?: { query: string; range: Range };
  /** Where Escape closed the menu; it stays closed for that trigger. */
  dismissed?: number;
}

export type SuggestKey = PluginKey<MenuState>;

export function suggestKey(name: string): SuggestKey {
  return new PluginKey<MenuState>(name);
}

/** The text of the cursor's block up to the cursor; chips read as U+FFFC. */
export function textBeforeCursor(editor: Editor): string | undefined {
  const { $from } = editor.state.selection;
  return $from.parent.isTextblock
    ? $from.parent.textBetween(0, $from.parentOffset, undefined, '￼')
    : undefined;
}

/**
 * Watches the text before the cursor with `find` and hands the query to
 * `menu`, which shows the choices and inserts the one picked.
 */
export function suggestPlugin(
  key: SuggestKey,
  find: FindQuery,
  menu: SuggestMenu,
): Plugin<MenuState> {
  return new Plugin<MenuState>({
    key,
    state: {
      init: () => ({}),
      apply(tr, previous, _old, state) {
        const dismissed = tr.getMeta(key) as number | undefined;
        const { selection } = state;
        const $from = selection.$from;
        if (
          !selection.empty ||
          !$from.parent.isTextblock ||
          $from.parent.type.spec.code
        ) {
          return {};
        }
        const before = $from.parent.textBetween(
          0,
          $from.parentOffset,
          undefined,
          '￼',
        );
        const found = find(before, $from.pos);
        if (!found) return {};
        const closedAt =
          dismissed ??
          (previous.dismissed !== undefined
            ? tr.mapping.map(previous.dismissed)
            : undefined);
        if (closedAt === found.range.from) return { dismissed: closedAt };
        return { active: found };
      },
    },
    view: (view) => {
      let shown: string | undefined;
      const update = () => {
        const active = key.getState(view.state)?.active;
        const id = active
          ? `${active.range.from}:${active.range.to}:${active.query}`
          : undefined;
        if (id === shown) return;
        shown = id;
        if (!active) return menu.onQuery(undefined);
        const coords = view.coordsAtPos(active.range.from);
        menu.onQuery({
          ...active,
          rect: { left: coords.left, top: coords.top, bottom: coords.bottom },
        });
      };
      return {
        update,
        destroy: () => {
          if (shown !== undefined) menu.onQuery(undefined);
        },
      };
    },
    props: {
      handleKeyDown(view, event) {
        const active = key.getState(view.state)?.active;
        if (!active) return false;
        if (event.key === 'Escape' && menu.shown?.() !== false) {
          view.dispatch(view.state.tr.setMeta(key, active.range.from));
          return true;
        }
        return menu.onKey(event);
      },
    },
  });
}

/** Closes a menu, as Escape does, until its trigger is typed again. */
export function dismissSuggest(editor: Editor, key: SuggestKey): void {
  if (editor.isDestroyed) return;
  const active = key.getState(editor.state)?.active;
  if (active) {
    editor.view.dispatch(editor.state.tr.setMeta(key, active.range.from));
  }
}

/** True while the menu for `key` is open in this editor. */
export function suggestOpen(editor: Editor, key: SuggestKey): boolean {
  return !!key.getState(editor.state)?.active;
}
