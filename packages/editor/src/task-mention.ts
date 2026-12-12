import { TaskId, type TaskStatus } from '@ariadne/contracts';
import type { DrawIcon, EditorIcon } from './editor-options.ts';
import {
  Extension,
  InputRule,
  Node,
  type Editor,
  type Range,
} from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, type Transaction } from '@tiptap/pm/state';
import { Mapping } from '@tiptap/pm/transform';
import {
  dismissSuggest,
  suggestKey,
  suggestOpen,
  suggestPlugin,
  type SuggestMenu,
} from './suggest.ts';

/** Name of the node for a task chip. */
export const TASK_MENTION_NODE = 'taskMention';

/** What a task chip shows. */
export interface TaskChipInfo {
  id: string;
  key: string;
  title: string;
  status: TaskStatus;
}

const taskId = (value: unknown) =>
  TaskId.safeParse(value).success ? (value as string) : undefined;

export interface TaskMentionOptions {
  /** A task as it is now, or undefined when it no longer exists. */
  task: (id: string) => TaskChipInfo | undefined;
  /** The task with a key such as `T-12`, for turning a typed key into a chip. */
  taskByKey: (key: string) => TaskChipInfo | undefined;
  /** Opens a task. */
  openTask: (id: string) => void;
  /**
   * False until the tasks have loaded; meanwhile chips show what they stored
   * instead of calling their task deleted.
   */
  tasksReady: () => boolean;
  /** Draws the status mark as the app's icon; without it, a text mark. */
  drawIcon: DrawIcon | undefined;
}

/** Each status's icon, and the text mark used without `drawIcon`. */
const MARKS: Record<TaskStatus | 'deleted', [EditorIcon, string]> = {
  todo: ['statusTodo', '○'],
  doing: ['statusDoing', '◐'],
  done: ['statusDone', '✓'],
  deleted: ['close', '×'],
};

interface TaskMentionStorage {
  /** Draws every chip again, after tasks changed. */
  refresh: Set<() => void>;
}

const STATUS_WORDS: Record<TaskStatus, string> = {
  todo: 'To do',
  doing: 'Doing',
  done: 'Done',
};

/** The chip's text: `T-12 Title`, from the task or what was stored. */
function label(task: { key: string; title: string }): string {
  const title = task.title.replace(/\s+/g, ' ').trim() || 'Untitled';
  return task.key ? `${task.key} ${title}` : title;
}

/** The key and title a chip kept from when the task was mentioned. */
function storedTask(node: PMNode): { key: string; title: string } {
  return { key: String(node.attrs.key), title: String(node.attrs.title) };
}

/**
 * A task mentioned in a page, shown as a chip with the task's key, current
 * title and status. `key` and `title` keep what it was when mentioned, for a
 * task that is gone.
 */
export const TaskMention = Node.create<TaskMentionOptions, TaskMentionStorage>({
  name: TASK_MENTION_NODE,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addOptions() {
    return {
      task: () => undefined,
      taskByKey: () => undefined,
      openTask: () => {},
      tasksReady: () => true,
      drawIcon: undefined,
    };
  },

  addStorage() {
    return { refresh: new Set() };
  },

  addAttributes() {
    return {
      taskId: { default: '' },
      key: { default: '' },
      title: { default: '' },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'a[data-task-mention]',
        // Ahead of the Link mark, which also matches <a>.
        priority: 60,
        getAttrs: (element) => {
          const id = taskId(element.getAttribute('data-task-mention'));
          if (!id) return false;
          const text = element.textContent;
          const match = /^(T-\d+)\s*([\s\S]*)$/.exec(text);
          return match
            ? { taskId: id, key: match[1], title: match[2] }
            : { taskId: id, title: text };
        },
      },
    ];
  },

  renderHTML({ node }) {
    // Copied chips carry the task's current key and title.
    const id = String(node.attrs.taskId);
    const task = this.options.task(id);
    return [
      'a',
      { class: 'task-mention', 'data-task-mention': id },
      label(task ?? storedTask(node)),
    ];
  },

  renderText({ node }) {
    const task = this.options.task(String(node.attrs.taskId));
    return label(task ?? storedTask(node));
  },

  addNodeView() {
    return ({ node: initial }) => {
      let node = initial;
      const dom = document.createElement('a');
      dom.className = 'task-mention';
      dom.contentEditable = 'false';
      const mark = document.createElement('span');
      mark.className = 'task-mention-status';
      mark.setAttribute('aria-hidden', 'true');
      const key = document.createElement('span');
      key.className = 'task-mention-key';
      const title = document.createElement('span');
      title.className = 'task-mention-title';
      dom.append(mark, key, title);
      const { drawIcon } = this.options;
      const setMark = (kind: keyof typeof MARKS) => {
        if (mark.dataset.mark === kind) return;
        mark.dataset.mark = kind;
        const [name, text] = MARKS[kind];
        if (drawIcon) mark.replaceChildren(drawIcon(name));
        else mark.textContent = text;
      };
      const draw = () => {
        const id = String(node.attrs.taskId);
        dom.dataset.taskMention = id;
        const task = this.options.task(id);
        const loading = !task && !this.options.tasksReady();
        dom.classList.toggle('missing', !task && !loading);
        const shown = task ?? storedTask(node);
        key.textContent = shown.key;
        title.textContent =
          shown.title.replace(/\s+/g, ' ').trim() || 'Untitled';
        if (task) {
          dom.dataset.status = task.status;
          setMark(task.status);
          dom.title = `${STATUS_WORDS[task.status]}. Open task`;
          dom.setAttribute(
            'aria-label',
            `${label(task)}, ${STATUS_WORDS[task.status]}`,
          );
        } else if (loading) {
          delete dom.dataset.status;
          setMark('todo');
          dom.title = 'Open task';
          dom.setAttribute('aria-label', label(shown));
        } else {
          delete dom.dataset.status;
          setMark('deleted');
          dom.title = 'This task was deleted';
          dom.setAttribute('aria-label', `${label(shown)}, deleted task`);
        }
      };
      draw();
      // A click opens the task; selecting it to move or delete stays on the
      // keyboard, where Enter opens it.
      dom.addEventListener('click', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        const id = taskId(node.attrs.taskId);
        if (id && this.options.task(id)) this.options.openTask(id);
      });
      this.storage.refresh.add(draw);
      return {
        dom,
        update: (next) => {
          if (next.type !== node.type) return false;
          node = next;
          draw();
          return true;
        },
        destroy: () => this.storage.refresh.delete(draw),
      };
    };
  },

  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const { selection } = editor.state;
        if (
          !(selection instanceof NodeSelection) ||
          selection.node.type.name !== TASK_MENTION_NODE
        ) {
          return false;
        }
        const id = taskId(selection.node.attrs.taskId);
        if (id && this.options.task(id)) this.options.openTask(id);
        return true;
      },
    };
  },

  addInputRules() {
    // A key such as `T-12`, typed on its own and followed by a space or
    // punctuation, becomes a chip when that task exists. Backspace right
    // after turns it back into text.
    return [
      new InputRule({
        find: /(?:^|[\s([{"'“‘])(T-\d{1,9})([\s.,;:!?)\]}"'”’])$/,
        handler: ({ state, range, match }) => {
          const key = match[1]!;
          const task = this.options.taskByKey(key);
          if (!task) return null;
          const typed = match[2]!;
          // The range starts at the match, which may begin with the
          // character before the key, and ends after the typed character
          // when the editor has already inserted it.
          const from = range.from + match[0].length - typed.length - key.length;
          state.tr.replaceWith(from, range.to, [
            this.type.create({
              taskId: task.id,
              key: task.key,
              title: task.title,
            }),
            state.schema.text(typed),
          ]);
        },
      }),
    ];
  },
});

/** Shows every chip's current key, title and status again. */
export function refreshTaskMentions(editor: Editor): void {
  const storage = (
    editor.storage as unknown as Record<string, TaskMentionStorage | undefined>
  )[TASK_MENTION_NODE];
  for (const draw of storage?.refresh ?? []) draw();
}

/** Replaces `range` (such as the typed `/task query`) with a task chip. */
export function insertTaskMention(
  editor: Editor,
  range: Range,
  task: Pick<TaskChipInfo, 'id' | 'key' | 'title'>,
): boolean {
  return editor
    .chain()
    .focus()
    .insertContentAt(range, [
      {
        type: TASK_MENTION_NODE,
        attrs: { taskId: task.id, key: task.key, title: task.title },
      },
      { type: 'text', text: ' ' },
    ])
    .run();
}

// ── Typing /task ────────────────────────────────────────────────────────────

const menuKey = suggestKey('taskMentionMenu');
const TRIGGER = '/task';
/** Longest query; past this, `/task` is just text. */
const MAX_QUERY = 100;

/**
 * The `/task query` before the cursor, if any: `/task` at the start or after
 * a space, then nothing or a space and the query.
 */
export function findTaskQuery(
  textBefore: string,
  cursor: number,
): { query: string; range: Range } | undefined {
  const at = textBefore.lastIndexOf(TRIGGER);
  if (at === -1) return undefined;
  if (at > 0 && !/\s/.test(textBefore[at - 1]!)) return undefined;
  const rest = textBefore.slice(at + TRIGGER.length);
  if (rest && !/^\s/.test(rest)) return undefined;
  if (rest.length > MAX_QUERY + 1 || rest.includes('￼')) return undefined;
  return {
    query: rest.slice(1),
    range: { from: cursor - (textBefore.length - at), to: cursor },
  };
}

/**
 * Watches for `/task` in text and hands the query to `menu`, which shows the
 * tasks to pick from and calls `insertTaskMention` with the choice.
 */
export const TaskMentionSuggest = Extension.create<{
  menu: SuggestMenu | undefined;
}>({
  name: 'taskMentionSuggest',

  addOptions() {
    return { menu: undefined };
  },

  addProseMirrorPlugins() {
    const menu = this.options.menu;
    return menu ? [suggestPlugin(menuKey, findTaskQuery, menu)] : [];
  },
});

/** Closes the `/task` menu, as Escape does, until `/task` is typed again. */
export function dismissTaskMenu(editor: Editor): void {
  dismissSuggest(editor, menuKey);
}

/** True while the `/task` menu is open in this editor. */
export function taskMenuOpen(editor: Editor): boolean {
  return suggestOpen(editor, menuKey);
}

/**
 * The selected text as a task title, on one line, or undefined when nothing
 * (or only space) is selected.
 */
export function selectedTitle(editor: Editor): string | undefined {
  const { from, to, empty } = editor.state.selection;
  if (empty) return undefined;
  const text = editor.state.doc
    .textBetween(from, to, ' ', ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
  return text || undefined;
}

/**
 * Puts a chip for `task` in place of the text it was made from, when that
 * text is still there as plain text in one paragraph. Spaces around it stay.
 * Otherwise, such as when the selection holds other chips, the text stays
 * and the chip goes after it.
 */
export function replaceSelectionWithTask(
  editor: Editor,
  selection: { from: number; to: number; text: string },
  task: Pick<TaskChipInfo, 'id' | 'key' | 'title'>,
): boolean {
  const { state } = editor;
  const size = state.doc.content.size;
  const { from, to } = selection;
  const chip = {
    type: TASK_MENTION_NODE,
    attrs: { taskId: task.id, key: task.key, title: task.title },
  };
  let plain = from < to && to <= size;
  if (plain) {
    const $from = state.doc.resolve(from);
    plain = $from.parent.isTextblock && $from.sameParent(state.doc.resolve(to));
  }
  if (plain) {
    state.doc.nodesBetween(from, to, (node) => {
      if (node.isInline && !node.isText) plain = false;
    });
  }
  const raw = plain ? state.doc.textBetween(from, to) : '';
  if (plain && raw.replace(/\s+/g, ' ').trim() === selection.text) {
    const start = from + (raw.length - raw.trimStart().length);
    const end = to - (raw.length - raw.trimEnd().length);
    return editor
      .chain()
      .focus()
      .insertContentAt({ from: start, to: end }, chip)
      .run();
  }
  const at = Math.min(Math.max(state.selection.to, 0), size);
  return editor
    .chain()
    .focus()
    .insertContentAt(at, [{ type: 'text', text: ' ' }, chip])
    .run();
}

/**
 * Follows a range through the edits made from now on, here or arriving from
 * elsewhere. `stop` ends that and returns where the range is now.
 */
export function followRange(editor: Editor, range: Range): { stop(): Range } {
  const mapping = new Mapping();
  const follow = ({ transaction }: { transaction: Transaction }) =>
    mapping.appendMapping(transaction.mapping);
  editor.on('transaction', follow);
  return {
    stop() {
      editor.off('transaction', follow);
      return {
        from: mapping.map(range.from, 1),
        to: mapping.map(range.to, -1),
      };
    },
  };
}
