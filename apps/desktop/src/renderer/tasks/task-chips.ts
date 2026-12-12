import type {
  ListChange,
  ListRows,
  RewriteAsk,
  Task,
} from '@ariadne/contracts';
import {
  applyAiUpdate,
  createPageEditor,
  findTaskQuery,
  followRange,
  insertTaskMention,
  keyLabel,
  refreshTaskMentions,
  replaceSelectionWithTask,
  selectedTitle,
  type DrawIcon,
  type Editor,
  type PageEditorOptions,
  type SuggestQuery,
  type TaskChipInfo,
  type TasksBlocks,
} from '@ariadne/editor';
import type * as Y from 'yjs';
import { createAskAi } from '../ask-ai/ask-ai.ts';
import { addAskAiCommand } from '../ask-ai/command.ts';
import { createFormatBar } from '../format-bar/format-bar.ts';
import { lastAiChoice } from '../project-ai.ts';
import { createPageFind } from '../page-find/page-find.ts';
import { $, commandKey, isMac, type Shell } from '../shell.ts';
import type { EditorRole, MountedEditor } from './task-descriptions.ts';
import { createTaskMenu, type TaskChoice } from './parts/task-menu.ts';
import { createTasksBlocks } from '../tasks-block/tasks-blocks.ts';
import { followList, withRows } from '../list-changes.ts';
import { boardOrder } from './task-moves.ts';
import { renderDiagram } from '../diagrams/diagram-renderer.ts';
import { createPicker } from '../picker/picker.ts';
import { icon } from '../icons.ts';
import { isCommentKey } from '../comment-key.ts';
import { latestAnswer, type Asked } from '../latest-answer.ts';
import { linkNamesChanged } from '../databases/link-names.ts';

export interface TaskChipsOptions {
  /** Opens a task in the task view. */
  openTask(id: string): void;
  /** Starts a comment on the selected text. */
  startComment(): void;
}

export interface TaskChips {
  /** What page editors need to show task chips. */
  readonly chipOptions: {
    task(id: string): TaskChipInfo | undefined;
    taskByKey(key: string): TaskChipInfo | undefined;
    openTask(id: string): void;
    tasksReady(): boolean;
    drawIcon: DrawIcon;
  };
  /** The `/task` menu. */
  readonly taskMenu: ReturnType<typeof createTaskMenu>;
  /**
   * What only a page's editor needs: the `/task` menu, tasks blocks, and the
   * picker its other blocks draw their menus with.
   */
  readonly pageOptions: {
    taskMenu: ReturnType<typeof createTaskMenu>;
    tasksBlocks: TasksBlocks;
    createPicker: typeof createPicker;
    renderDiagram: typeof renderDiagram;
  };
  loadTasks(): Promise<void>;
  /** Takes a newer list of tasks (from the task view) over any on its way. */
  takeTasks(list: readonly Task[]): void;
  /**
   * Takes tasks this window changed (the calendar moved one, Home reordered
   * Today), loading the list again when a load was on its way.
   */
  takeChanged(changed: readonly Task[]): void;
  /** Takes a `tasks.changed` event: what another change did to the tasks. */
  tasksChanged(change: ListChange<Task>): void;
  /**
   * Shows a task's description in an editor with task chips, which redraw
   * with the tasks until it is destroyed. `options` are the rest of what a
   * page editor takes: images, links, conversations.
   */
  mountDescription(
    element: HTMLElement,
    doc: Y.Doc,
    label: string,
    options: Omit<PageEditorOptions, 'element' | 'doc' | 'label'> &
      Pick<EditorRole, 'comment'>,
  ): MountedEditor;
  readonly descriptionEditor: Editor | undefined;
  /**
   * Shows the format toolbar, with Make task and Comment, above text
   * selected in the page's `editor`, and lets Ctrl+F find in it.
   */
  watchPageSelection(editor: Editor): void;
  hideFormatBar(): void;
  /** The task the task view shows now, whose description Ask AI rewrites. */
  taskShown(id: string | undefined): void;
  /** Asks AI for `ask` over the text selected in `editor`, as Tidy memory does. */
  rewrite(editor: Editor, ask: RewriteAsk): void;
}

/**
 * Tasks inside pages: chips that show a task's current title and status,
 * the `/task` menu, and making a task from selected text.
 */
export function createTaskChips(
  shell: Shell,
  { openTask, startComment }: TaskChipsOptions,
): TaskChips {
  const { api, run } = shell;
  const editorElement = $('#editor');
  let shownTask: string | undefined;
  const askAi = createAskAi({
    api,
    // The project's model and sign-in, or Settings › AI's pick outside one.
    modelFor: (editor) => {
      const projectId =
        editor === descriptionEditor
          ? (tasksById.get(shownTask ?? '')?.projectId ?? null)
          : currentProject();
      const project = shell.projects.find((p) => p.id === projectId);
      return { ai: project?.ai ?? lastAiChoice(localStorage), projectId };
    },
  });
  const asking = {
    open: (editor: Editor) => askAi.open(editor),
    available: () => shell.connected,
  };
  addAskAiCommand(shell.commands, asking, () => [
    descriptionEditor,
    shell.current?.editor,
  ]);
  // One toolbar over selected text, for the page and task descriptions.
  const formatBar = createFormatBar(isMac(), asking);
  // And one find bar (Ctrl+F) for both.
  const pageFind = createPageFind(isMac());

  let tasksById = new Map<string, Task>();
  let tasksByKey = new Map<string, Task>();
  /** The open task description's editor, whose chips also need redrawing. */
  let descriptionEditor: Editor | undefined;
  /** The editors of the open task's comments, whose chips do too. */
  const commentEditors = new Set<Editor>();
  /** Only the newest list is shown; one taken from elsewhere drops it. */
  const taskLists = latestAnswer();
  /** A task being made from a selection or `/task`; one at a time. */
  let creatingTask = false;

  /** The open page's project, which tasks made in it join. */
  function currentProject(): string | null {
    return (
      shell.pages.find((p) => p.id === shell.current?.id)?.projectId ?? null
    );
  }

  /**
   * Keeps the tasks chips show, and redraws the chips. Given the `rows` that
   * changed, it updates the lookups for those alone.
   */
  function setTasks(list: readonly Task[], rows?: ListRows<Task>): void {
    shell.tasksReady = true;
    shell.taskList = list;
    if (rows) {
      for (const id of rows.removed) {
        const task = tasksById.get(id);
        tasksById.delete(id);
        if (task) tasksByKey.delete(task.key);
      }
      for (const task of rows.changed) {
        tasksById.set(task.id, task);
        tasksByKey.set(task.key, task);
      }
    } else {
      tasksById = new Map(list.map((task) => [task.id, task]));
      tasksByKey = new Map(list.map((task) => [task.key, task]));
    }
    if (shell.current) refreshTaskMentions(shell.current.editor);
    if (descriptionEditor) refreshTaskMentions(descriptionEditor);
    for (const editor of commentEditors) refreshTaskMentions(editor);
    blocks.refresh();
    linkNamesChanged();
    shell.renderDaily();
    shell.renderHome();
  }

  /** Takes a newer list over any still on its way. */
  function takeTasks(list: readonly Task[]): void {
    taskLists.drop();
    setTasks(list);
  }

  /**
   * Applies the tasks changes touched (`tasks.changed`), a burst at a time,
   * or loads them all again after a change without rows or a missed one.
   */
  const taskChanges = followList<Task>(
    (taken) => {
      if (!shell.connected) return;
      if (taken.reload) run(loadTasks());
      else if (shell.tasksReady)
        setTasks(withRows(shell.taskList, taken.rows, boardOrder), taken.rows);
    },
    { order: boardOrder },
  );

  /** The latest load still on its way, if any. */
  let loading: Asked | undefined;

  async function loadTasks(): Promise<void> {
    const asked = taskLists.ask();
    loading = asked;
    const list = await taskChanges
      .load(() => api.call('tasks.list'))
      .finally(() => {
        if (loading === asked) loading = undefined;
      });
    if (asked.stale()) return;
    setTasks(list);
    blocks.reloadLabels();
  }

  /**
   * Takes what a tick in a tasks block changed. A load on its way may hold
   * someone else's changes too, so it is asked for again rather than dropped.
   */
  function takeTick(list: readonly Task[]): void {
    const reload = loading !== undefined;
    takeTasks(list);
    if (reload) run(loadTasks());
  }

  const chipOptions = {
    task: (id: string): TaskChipInfo | undefined => tasksById.get(id),
    taskByKey: (key: string): TaskChipInfo | undefined => tasksByKey.get(key),
    openTask: (id: string) => openTask(id),
    tasksReady: () => shell.tasksReady,
    drawIcon: icon,
  };

  const blocks = createTasksBlocks({
    api,
    tasks: () => shell.taskList,
    ready: () => shell.tasksReady,
    projects: () => shell.projects,
    pageProject: currentProject,
    takeTasks: takeTick,
    loadTasks,
    openTask,
    run,
    showError: shell.showError,
  });

  const taskMenu = createTaskMenu({
    root: $('#task-menu'),
    tasks: () => shell.taskList,
    choose: (choice, query) => run(mentionTask(choice, query)),
  });

  /** Adds a task the host just made, so its chip shows it at once. */
  function addTask(task: Task): void {
    taskLists.drop();
    setTasks([...shell.taskList.filter((t) => t.id !== task.id), task]);
  }

  /** Puts a chip for the chosen task where `/task query` was typed. */
  async function mentionTask(
    choice: TaskChoice,
    query: SuggestQuery,
  ): Promise<void> {
    const session = shell.current;
    if (!session) return;
    let task: Task;
    if (choice.kind === 'task') {
      task = choice.task;
    } else {
      if (creatingTask) return;
      creatingTask = true;
      try {
        task = await api.call('tasks.create', {
          title: choice.title,
          projectId: currentProject(),
        });
      } finally {
        creatingTask = false;
      }
      addTask(task);
    }
    if (shell.current !== session) return;
    const { editor } = session;
    // Creating the task took a moment: find the `/task` at the cursor again,
    // or put the chip at the cursor.
    const { selection } = editor.state;
    const { $from } = selection;
    const again = $from.parent.isTextblock
      ? findTaskQuery(
          $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc'),
          $from.pos,
        )
      : undefined;
    const range =
      selection.empty && again?.query.startsWith(query.query)
        ? again.range
        : { from: selection.from, to: selection.to };
    insertTaskMention(editor, range, task);
  }

  /** Makes a task from the selected text and puts its chip in its place. */
  async function makeTaskFromSelection(): Promise<void> {
    const session = shell.current;
    if (!session || !shell.connected || creatingTask) return;
    const { editor } = session;
    const title = selectedTitle(editor);
    if (!title) return;
    const { from, to } = editor.state.selection;
    hideFormatBar();
    // Follow the selection through edits made while the task is created.
    const range = followRange(editor, { from, to });
    creatingTask = true;
    let task: Task;
    let now: { from: number; to: number };
    try {
      task = await api.call('tasks.create', {
        title,
        projectId: currentProject(),
      });
    } finally {
      creatingTask = false;
      now = range.stop();
    }
    addTask(task);
    if (shell.current !== session || editor.isDestroyed) {
      shell.showNotice(`Created ${task.key}.`);
      return;
    }
    replaceSelectionWithTask(editor, { ...now, text: title }, task);
  }

  function hideFormatBar(): void {
    formatBar.hide();
  }

  /** Shows the toolbar, with Make task and Comment, over selected text. */
  function watchPageSelection(editor: Editor): void {
    pageFind.watch(editor);
    const online = () => shell.connected && selectedTitle(editor) !== undefined;
    formatBar.watch(editor, [
      {
        text: 'Make task',
        title: `Make a task from the selected text (${keyLabel('Mod-Shift-Enter')})`,
        available: online,
        run: () => run(makeTaskFromSelection()),
      },
      {
        text: 'Comment',
        title: `Comment on the selected text (${keyLabel('Mod-Alt-m')})`,
        available: online,
        run: () => {
          hideFormatBar();
          startComment();
        },
      },
    ]);
  }

  editorElement.addEventListener(
    'keydown',
    (event) => {
      const mod = commandKey(event);
      const { current } = shell;
      if (
        mod &&
        event.shiftKey &&
        !event.altKey &&
        event.key === 'Enter' &&
        current &&
        selectedTitle(current.editor)
      ) {
        event.preventDefault();
        event.stopPropagation();
        run(makeTaskFromSelection());
      } else if (isCommentKey(event) && current && shell.connected) {
        event.preventDefault();
        event.stopPropagation();
        hideFormatBar();
        startComment();
      }
    },
    true,
  );

  return {
    chipOptions,
    taskMenu,
    pageOptions: {
      taskMenu,
      tasksBlocks: blocks.editor,
      createPicker,
      renderDiagram,
    },
    loadTasks,
    takeTasks,
    takeChanged: (changed) =>
      takeTick(
        withRows(
          shell.taskList,
          { changed: [...changed], removed: [] },
          boardOrder,
        ),
      ),
    tasksChanged: (change) => taskChanges.add(change),
    mountDescription(element, doc, label, { comment, ...options }) {
      const editor = createPageEditor({
        element,
        doc,
        ...options,
        ...chipOptions,
        createPicker,
        renderDiagram,
        label: () => label,
      });
      if (comment) {
        editor.setEditable(comment.editable);
        commentEditors.add(editor);
      } else {
        pageFind.watch(editor);
        descriptionEditor = editor;
      }
      if (editor.isEditable) formatBar.watch(editor);
      return {
        destroy: () => {
          if (descriptionEditor === editor) descriptionEditor = undefined;
          commentEditors.delete(editor);
          editor.destroy();
          element.replaceChildren();
        },
        focus: () => editor.commands.focus('end'),
        applyAiUpdate: (update) => applyAiUpdate(editor, doc, update),
        setEditable: (editable) => editor.setEditable(editable),
      };
    },
    get descriptionEditor() {
      return descriptionEditor;
    },
    watchPageSelection,
    hideFormatBar,
    taskShown: (id) => {
      shownTask = id;
    },
    rewrite: (editor, ask) => askAi.ask(editor, ask),
  };
}
