import {
  DATABASE_BLOCK_NODE,
  databaseBlockAttrs,
  databaseBlockFromHref,
  databaseBlockHref,
  EMPTY_DATABASE_BLOCK,
  type DatabaseBlockAttrs,
} from '@ariadne/contracts';
import { Node } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
import { PAGE_LINK_NODE } from './page-link.ts';

/*
 * A database block (#911): a database made inside the page, or a view of
 * one that lives elsewhere, drawn live by the app. The node keeps only
 * which database and view it shows; everything else lives in the host.
 */

/** One database block on screen, drawn by the app. */
export interface DatabaseBlockView {
  /** Draws the block again for its attributes, which may have changed. */
  update(attrs: DatabaseBlockAttrs): void;
  /** Puts the keyboard inside the block. */
  focus(): void;
  destroy(): void;
}

/** What a block can do to itself in the page, each undone with Ctrl+Z. */
export interface DatabaseBlockActions {
  /** Saves which database or view it shows. */
  setAttrs(attrs: DatabaseBlockAttrs): void;
  /** Puts a link to page `id` in the block's place (Turn into page). */
  becomePageLink(id: string): void;
  /** Takes the block out of the page; the database stays. */
  remove(): void;
  /** Gives the keyboard back to the page, with the block selected. */
  leave(): void;
  /** Whether the page can be changed (not a read-only copy). */
  editable(): boolean;
}

/** What database blocks need from the app. */
export interface DatabaseBlocks {
  /** Draws a block into `dom` and keeps it current. */
  mount(
    dom: HTMLElement,
    attrs: DatabaseBlockAttrs,
    actions: DatabaseBlockActions,
  ): DatabaseBlockView;
  /**
   * Makes a new database inside the open page for `/database`, and says
   * what the block shows; undefined when it could not.
   */
  createInline(): Promise<DatabaseBlockAttrs | undefined>;
}

const attrsOf = (node: PMNode) => databaseBlockAttrs(node.attrs);

/** Each block's view by its element, so Enter can step into it. */
const views = new WeakMap<Element, DatabaseBlockView>();

/**
 * A live database or view in a page. Without the app it shows its name
 * only, as in a version being previewed.
 */
export const DatabaseBlock = Node.create<{
  blocks: DatabaseBlocks | undefined;
}>({
  name: DATABASE_BLOCK_NODE,
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addOptions() {
    return { blocks: undefined };
  },

  addAttributes() {
    return {
      databaseId: { default: EMPTY_DATABASE_BLOCK.databaseId },
      viewId: { default: EMPTY_DATABASE_BLOCK.viewId },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-database-block]',
        getAttrs: (element) =>
          databaseBlockFromHref(
            element.getAttribute('data-database-block') ?? '',
          ) ?? false,
      },
    ];
  },

  renderHTML({ node }) {
    const attrs = attrsOf(node);
    return [
      'div',
      {
        class: 'database-block',
        ...(attrs.databaseId
          ? { 'data-database-block': databaseBlockHref(attrs) }
          : {}),
      },
      'Database',
    ];
  },

  renderText() {
    return '[Database]';
  },

  addKeyboardShortcuts() {
    return {
      // Enter on a selected block steps into its rows.
      Enter: ({ editor }) => {
        const { selection } = editor.state;
        if (!(selection instanceof NodeSelection)) return false;
        if (selection.node.type.name !== this.name) return false;
        const dom = editor.view.nodeDOM(selection.from);
        const view = dom instanceof Element ? views.get(dom) : undefined;
        if (!view) return false;
        view.focus();
        return true;
      },
    };
  },

  addNodeView() {
    const { blocks } = this.options;
    if (!blocks) return null;
    return ({ node: initial, editor, getPos }) => {
      let node = initial;
      const dom = document.createElement('div');
      dom.className = 'database-block';
      dom.contentEditable = 'false';
      /** Where the block is now, if it is still this block. */
      const here = (): number | undefined => {
        const pos = getPos();
        if (pos === undefined || editor.state.doc.nodeAt(pos) !== node) {
          return undefined;
        }
        return pos;
      };
      const actions: DatabaseBlockActions = {
        setAttrs: (attrs) => {
          const pos = here();
          if (!editor.isEditable || pos === undefined) return;
          editor.view.dispatch(
            editor.state.tr.setNodeMarkup(pos, undefined, attrs),
          );
        },
        becomePageLink: (id) => {
          const pos = here();
          const { schema } = editor.state;
          const link = schema.nodes[PAGE_LINK_NODE];
          if (!editor.isEditable || pos === undefined || !link) return;
          const line = schema.nodes.paragraph!.create(
            null,
            link.create({ pageId: id }),
          );
          editor.view.dispatch(
            editor.state.tr.replaceWith(pos, pos + node.nodeSize, line),
          );
          editor.commands.focus();
        },
        remove: () => {
          const pos = here();
          if (!editor.isEditable || pos === undefined) return;
          editor.view.dispatch(
            editor.state.tr.delete(pos, pos + node.nodeSize),
          );
          editor.commands.focus();
        },
        leave: () => {
          const pos = here();
          if (pos === undefined) return;
          editor.chain().setNodeSelection(pos).focus().run();
        },
        editable: () => editor.isEditable,
      };
      const view = blocks.mount(dom, attrsOf(node), actions);
      views.set(dom, view);
      return {
        dom,
        update: (next) => {
          if (next.type !== node.type) return false;
          const changed =
            next.attrs.databaseId !== node.attrs.databaseId ||
            next.attrs.viewId !== node.attrs.viewId;
          node = next;
          // ProseMirror calls this on many unrelated changes (lessons).
          if (changed) view.update(attrsOf(node));
          return true;
        },
        // Its rows, menus and fields are the app's, not the editor's.
        stopEvent: (event) =>
          event.target instanceof globalThis.Node &&
          event.target !== dom &&
          dom.contains(event.target),
        ignoreMutation: () => true,
        destroy: () => {
          views.delete(dom);
          view.destroy();
        },
      };
    };
  },
});
