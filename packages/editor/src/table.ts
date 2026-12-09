import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { TableKit } from '@tiptap/extension-table';

/** Simple tables: no column resizing, the first row can be a header. */
export const PageTable = TableKit.configure({
  table: { resizable: false, allowTableNodeSelection: true },
});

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
  run: (editor: Editor) => boolean;
}

/** What the table toolbar offers, in order. */
export const TABLE_ACTIONS: readonly TableAction[] = [
  {
    id: 'rowAbove',
    label: 'Add a row above',
    text: '↑ Row',
    run: (editor) => editor.chain().focus().addRowBefore().run(),
  },
  {
    id: 'rowBelow',
    label: 'Add a row below',
    text: '↓ Row',
    run: (editor) => editor.chain().focus().addRowAfter().run(),
  },
  {
    id: 'columnLeft',
    label: 'Add a column to the left',
    text: '← Column',
    run: (editor) => editor.chain().focus().addColumnBefore().run(),
  },
  {
    id: 'columnRight',
    label: 'Add a column to the right',
    text: '→ Column',
    run: (editor) => editor.chain().focus().addColumnAfter().run(),
  },
  {
    id: 'deleteRow',
    label: 'Delete this row',
    text: '− Row',
    run: (editor) => editor.chain().focus().deleteRow().run(),
  },
  {
    id: 'deleteColumn',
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

/**
 * A row of buttons above the table the cursor is in: add and remove rows and
 * columns, turn the header on or off, delete the table. Tab and Shift+Tab
 * move between cells; Tab in the last cell adds a row.
 */
export const TableTools = Extension.create({
  name: 'tableTools',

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
            button.title = action.label;
            button.setAttribute('aria-label', action.label);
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
            const hostRect = host.getBoundingClientRect();
            const rect = dom.getBoundingClientRect();
            bar.hidden = false;
            bar.style.top = `${rect.top - hostRect.top}px`;
            bar.style.left = `${rect.left - hostRect.left}px`;
          };
          place();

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
              bar.remove();
            },
          };
        },
      }),
    ];
  },
});
