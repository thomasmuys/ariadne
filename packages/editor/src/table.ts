import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import {
  Table,
  TableCell,
  TableHeader,
  TableRow,
} from '@tiptap/extension-table';

/**
 * Simple tables: no column resizing, the first row can be a header, and
 * cells hold paragraphs only, which is all a Markdown table can say.
 */
export const PageTable = [
  Table.configure({ resizable: false, allowTableNodeSelection: true }),
  TableRow,
  TableHeader.extend({ content: 'paragraph+' }),
  TableCell.extend({ content: 'paragraph+' }),
];

/** The table the selection is in: its position, or undefined. */
export function tableAt(state: EditorState): number | undefined {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).type.name === 'table') return $from.before(depth);
  }
  return undefined;
}

/** A button on the table toolbar and what it does. */
interface TableAction {
  id: string;
  label: string;
  text: string;
  /** Its key, as ProseMirror names it, if it has one. */
  key?: string;
  run: (editor: Editor) => boolean;
}

/** What the table toolbar offers, in order. */
export const TABLE_ACTIONS: readonly TableAction[] = [
  {
    id: 'rowAbove',
    key: 'Mod-Alt-ArrowUp',
    label: 'Add a row above',
    text: '↑ Row',
    run: (editor) => editor.chain().focus().addRowBefore().run(),
  },
  {
    id: 'rowBelow',
    key: 'Mod-Alt-ArrowDown',
    label: 'Add a row below',
    text: '↓ Row',
    run: (editor) => editor.chain().focus().addRowAfter().run(),
  },
  {
    id: 'columnLeft',
    key: 'Mod-Alt-ArrowLeft',
    label: 'Add a column to the left',
    text: '← Column',
    run: (editor) => editor.chain().focus().addColumnBefore().run(),
  },
  {
    id: 'columnRight',
    key: 'Mod-Alt-ArrowRight',
    label: 'Add a column to the right',
    text: '→ Column',
    run: (editor) => editor.chain().focus().addColumnAfter().run(),
  },
  {
    id: 'deleteRow',
    key: 'Mod-Alt-Backspace',
    label: 'Delete this row',
    text: '− Row',
    run: (editor) => editor.chain().focus().deleteRow().run(),
  },
  {
    id: 'deleteColumn',
    key: 'Mod-Alt-Shift-Backspace',
    label: 'Delete this column',
    text: '− Column',
    run: (editor) => editor.chain().focus().deleteColumn().run(),
  },
  {
    id: 'headerRow',
    label: 'Turn the header row on or off',
    text: 'Header',
    run: (editor) => editor.chain().focus().toggleHeaderRow().run(),
  },
  {
    id: 'deleteTable',
    label: 'Delete the table',
    text: 'Delete table',
    run: (editor) => editor.chain().focus().deleteTable().run(),
  },
];

const toolsKey = new PluginKey('tableTools');

function isMac(): boolean {
  return typeof navigator !== 'undefined' && navigator.platform.includes('Mac');
}

/** A key as people read it: `Ctrl+Alt+↓`, `Ctrl+B`. */
export function keyLabel(key: string): string {
  const names: Record<string, string> = {
    Mod: isMac() ? '⌘' : 'Ctrl',
    Alt: isMac() ? '⌥' : 'Alt',
    Shift: 'Shift',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
  };
  return (
    key
      .split('-')
      // A letter key reads as its key cap: Ctrl+B.
      .map(
        (part) =>
          names[part] ?? (part.length === 1 ? part.toUpperCase() : part),
      )
      .join('+')
  );
}

/**
 * A row of buttons above the table the cursor is in: add and remove rows and
 * columns, turn the header on or off, delete the table. Tab and Shift+Tab
 * move between cells; Tab in the last cell adds a row.
 */
export const TableTools = Extension.create({
  name: 'tableTools',

  addKeyboardShortcuts() {
    const shortcuts: Record<string, () => boolean> = {};
    for (const action of TABLE_ACTIONS) {
      if (!action.key) continue;
      shortcuts[action.key] = () =>
        tableAt(this.editor.state) !== undefined && action.run(this.editor);
    }
    return shortcuts;
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: toolsKey,
        view(view) {
          const host = view.dom.parentElement;
          const bar = document.createElement('div');
          bar.className = 'table-tools';
          bar.setAttribute('role', 'toolbar');
          bar.setAttribute('aria-label', 'Table');
          bar.hidden = true;
          for (const action of TABLE_ACTIONS) {
            const button = document.createElement('button');
            button.type = 'button';
            button.dataset.action = action.id;
            button.textContent = action.text;
            const keys = action.key && keyLabel(action.key);
            button.title = keys ? `${action.label} (${keys})` : action.label;
            button.setAttribute('aria-label', action.label);
            if (action.key) {
              button.setAttribute(
                'aria-keyshortcuts',
                action.key.replace('Mod', isMac() ? 'Meta' : 'Control'),
              );
            }
            // Keep the cursor in its cell, which says where to add or delete.
            button.addEventListener('mousedown', (event) =>
              event.preventDefault(),
            );
            button.addEventListener('click', () => {
              if (tableAt(editor.state) !== undefined) action.run(editor);
            });
            bar.append(button);
          }
          host?.append(bar);

          const place = () => {
            const pos = view.editable ? tableAt(view.state) : undefined;
            const dom =
              pos === undefined ? null : (view.nodeDOM(pos) as HTMLElement);
            if (!host || !dom?.getBoundingClientRect) {
              bar.hidden = true;
              return;
            }
            // Inside a folded toggle: nothing to show it over.
            if (dom.closest('[hidden]')) {
              bar.hidden = true;
              return;
            }
            const hostRect = host.getBoundingClientRect();
            const rect = dom.getBoundingClientRect();
            bar.hidden = false;
            bar.style.top = `${rect.top - hostRect.top}px`;
            bar.style.left = `${rect.left - hostRect.left}px`;
          };
          place();
          // Layout moves without an edit too: a toggle folds, an image
          // loads, the window resizes.
          const watch =
            typeof ResizeObserver === 'undefined'
              ? undefined
              : new ResizeObserver(() => place());
          watch?.observe(view.dom);
          if (host) watch?.observe(host);

          return {
            update(_view, previous) {
              if (
                previous.doc.eq(view.state.doc) &&
                previous.selection.eq(view.state.selection)
              ) {
                return;
              }
              place();
            },
            destroy() {
              watch?.disconnect();
              bar.remove();
            },
          };
        },
      }),
    ];
  },
});
