import {
  ALL_TASKS_BLOCK,
  TASKS_BLOCK_NODE,
  tasksBlockFilter,
  tasksBlockFromHref,
  tasksBlockHref,
  type TasksBlockFilter,
} from '@ariadne/contracts';
import { Node } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';

/** One tasks block on screen, drawn by the app. */
export interface TasksBlockView {
  /** Draws the block again for its filter, which may have changed. */
  update(filter: TasksBlockFilter): void;
  destroy(): void;
}

/** What tasks blocks need from the app. */
export interface TasksBlocks {
  /**
   * Draws a block into `dom` and keeps it current as tasks change.
   * `setFilter` saves a new filter in the page, where undo and other
   * windows see it; it does nothing in a page that can't be edited.
   */
  mount(
    dom: HTMLElement,
    filter: TasksBlockFilter,
    setFilter: (filter: TasksBlockFilter) => void,
  ): TasksBlockView;
  /** The filter a new block starts with, such as the page's project. */
  defaults(): TasksBlockFilter;
}

const filterOf = (node: PMNode) => tasksBlockFilter(node.attrs);

/** The words a block stands for where only text fits. */
const blockText = (filter: TasksBlockFilter) =>
  filter.layout === 'board' ? 'Task board' : 'Task list';

/**
 * A live list or board of tasks in a page, chosen by a filter kept in the
 * node's attributes. The app draws it (`TasksBlocks.mount`); without the app
 * it shows its name only.
 */
export const TasksBlock = Node.create<{ blocks: TasksBlocks | undefined }>({
  name: TASKS_BLOCK_NODE,
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addOptions() {
    return { blocks: undefined };
  },

  addAttributes() {
    const attrs: Record<string, { default: string }> = {};
    for (const [key, value] of Object.entries(ALL_TASKS_BLOCK)) {
      attrs[key] = { default: value };
    }
    return attrs;
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-tasks-block]',
        getAttrs: (element) =>
          tasksBlockFromHref(element.getAttribute('data-tasks-block') ?? '') ??
          false,
      },
    ];
  },

  renderHTML({ node }) {
    const filter = filterOf(node);
    return [
      'div',
      { class: 'tasks-block', 'data-tasks-block': tasksBlockHref(filter) },
      blockText(filter),
    ];
  },

  renderText({ node }) {
    return `[${blockText(filterOf(node))}]`;
  },

  addNodeView() {
    const { blocks } = this.options;
    if (!blocks) return null;
    return ({ node: initial, editor, getPos }) => {
      let node = initial;
      const dom = document.createElement('div');
      dom.className = 'tasks-block';
      dom.contentEditable = 'false';
      const setFilter = (filter: TasksBlockFilter) => {
        const pos = getPos();
        if (!editor.isEditable || pos === undefined) return;
        if (editor.state.doc.nodeAt(pos) !== node) return;
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, filter),
        );
      };
      const view = blocks.mount(dom, filterOf(node), setFilter);
      return {
        dom,
        update: (next) => {
          if (next.type !== node.type) return false;
          node = next;
          view.update(filterOf(node));
          return true;
        },
        // Its controls are the app's, not the editor's.
        stopEvent: (event) =>
          event.target instanceof Element &&
          // Its filters take their own events, and so do their menus
          // (listboxes), which the app places inside the node view.
          event.target.closest('input, select, button, [role="listbox"]') !==
            null,
        ignoreMutation: () => true,
        destroy: () => view.destroy(),
      };
    };
  },
});
