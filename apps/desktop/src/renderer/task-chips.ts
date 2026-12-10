import type { Task } from '@ariadne/contracts';
import {
  applyAiUpdate,
  createPageEditor,
  findTaskQuery,
  followRange,
  insertTaskMention,
  refreshTaskMentions,
  replaceSelectionWithTask,
  selectedTitle,
  type Editor,
  type PageEditorOptions,
  type SuggestQuery,
  type TaskChipInfo,
  type TasksBlocks,
} from '@ariadne/editor';
import type * as Y from 'yjs';
import { $, commandKey, isMac, type Shell } from './shell.ts';
import type { MountedEditor } from './task-descriptions.ts';
import { createTaskMenu, type TaskChoice } from './task-menu.ts';
import { createTasksBlocks } from './tasks-block/tasks-blocks.ts';
import { createPicker } from './picker/picker.ts';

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
  };
  loadTasks(): Promise<void>;
  /** Takes a newer list of tasks (from the task view) over any on its way. */
  takeTasks(list: readonly Task[]): void;
  /**
   * Shows a task's description in an editor with task chips, which redraw
   * with the tasks until it is destroyed. `options` are the rest of what a
   * page editor takes: images, links, conversations.
   */
  mountDescription(
    element: HTMLElement,
    doc: Y.Doc,
    label: string,
    options: Omit<PageEditorOptions, 'element' | 'doc' | 'label'>,
  ): MountedEditor;
  readonly descriptionEditor: Editor | undefined;
  /** Shows "Make task" and "Comment" above text selected in `editor`. */
  watchSelection(editor: Editor): void;
  hideMakeTask(): void;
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
  const mainArea = $('main');
  const editorElement = $('#editor');
  const makeTaskButton = $<HTMLButtonElement>('#make-task');
  const addCommentButton = $<HTMLButtonElement>('#add-comment');

  let tasksById = new Map<string, Task>();
  let tasksByKey = new Map<string, Task>();
  /** The open task description's editor, whose chips also need redrawing. */
  let descriptionEditor: Editor | undefined;
  let tasksSequence = 0;
  /** A task being made from a selection or `/task`; one at a time. */
  let creatingTask = false;

  /** The open page's project, which tasks made in it join. */
  function currentProject(): string | null {
    return (
      shell.pages.find((p) => p.id === shell.current?.id)?.projectId ?? null
    );
  }

  /** Keeps the tasks chips show, and redraws the chips. */
  function setTasks(list: readonly Task[]): void {
    shell.tasksReady = true;
    shell.taskList = list;
    tasksById = new Map(list.map((task) => [task.id, task]));
    tasksByKey = new Map(list.map((task) => [task.key, task]));
    if (shell.current) refreshTaskMentions(shell.current.editor);
    if (descriptionEditor) refreshTaskMentions(descriptionEditor);
    blocks.refresh();
    shell.renderDaily();
    shell.renderHome();
  }

  /** Takes a newer list over any still on its way. */
  function takeTasks(list: readonly Task[]): void {
    tasksSequence += 1;
    setTasks(list);
  }

  /** The latest load still on its way, if any. */
  let loading = 0;

  async function loadTasks(): Promise<void> {
    const sequence = ++tasksSequence;
    loading = sequence;
    const list = await api.call('tasks.list').finally(() => {
      if (loading === sequence) loading = 0;
    });
    if (sequence !== tasksSequence) return;
    setTasks(list);
    blocks.reloadLabels();
  }

  /**
   * Takes what a tick in a tasks block changed. A load on its way may hold
   * someone else's changes too, so it is asked for again rather than dropped.
   */
  function takeTick(list: readonly Task[]): void {
    const reload = loading !== 0;
    takeTasks(list);
    if (reload) run(loadTasks());
  }

  const chipOptions = {
    task: (id: string): TaskChipInfo | undefined => tasksById.get(id),
    taskByKey: (key: string): TaskChipInfo | undefined => tasksByKey.get(key),
    openTask: (id: string) => openTask(id),
    tasksReady: () => shell.tasksReady,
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
    tasksSequence += 1;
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
    hideMakeTask();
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

  function hideMakeTask(): void {
    makeTaskButton.hidden = true;
    addCommentButton.hidden = true;
  }

  /** Shows "Make task" above selected text while the editor has focus. */
  function watchSelection(editor: Editor): void {
    const update = () => {
      if (
        !shell.connected ||
        !editor.isFocused ||
        editor.isDestroyed ||
        !selectedTitle(editor)
      ) {
        hideMakeTask();
        return;
      }
      const { to } = editor.state.selection;
      const coords = editor.view.coordsAtPos(to);
      makeTaskButton.hidden = false;
      const width = makeTaskButton.offsetWidth;
      makeTaskButton.style.left = `${Math.max(8, Math.min(coords.left, window.innerWidth - width - 8))}px`;
      makeTaskButton.style.top = `${Math.max(8, coords.top - makeTaskButton.offsetHeight - 6)}px`;
      // Comment sits beside it, or before it near the right edge.
      addCommentButton.hidden = false;
      const left = parseFloat(makeTaskButton.style.left);
      const commentWidth = addCommentButton.offsetWidth;
      addCommentButton.style.left = `${
        left + width + 4 + commentWidth <= window.innerWidth - 8
          ? left + width + 4
          : Math.max(8, left - commentWidth - 4)
      }px`;
      addCommentButton.style.top = makeTaskButton.style.top;
    };
    editor.on('selectionUpdate', update);
    editor.on('focus', update);
    editor.on('blur', hideMakeTask);
  }

  // It is placed once; scrolling or resizing would leave it behind.
  mainArea.addEventListener('scroll', hideMakeTask, true);
  window.addEventListener('resize', hideMakeTask);
  // The button must not take the selection away from the editor.
  makeTaskButton.addEventListener('mousedown', (event) =>
    event.preventDefault(),
  );
  makeTaskButton.addEventListener('click', () => run(makeTaskFromSelection()));
  addCommentButton.addEventListener('mousedown', (event) =>
    event.preventDefault(),
  );
  addCommentButton.addEventListener('click', () => {
    hideMakeTask();
    startComment();
  });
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
      } else if (
        mod &&
        event.altKey &&
        !event.shiftKey &&
        // AltGr is Ctrl+Alt on Windows: leave it to type with.
        !event.getModifierState('AltGraph') &&
        (event.key.toLowerCase() === 'm' ||
          // Option changes the key on a Mac.
          (isMac() && event.code === 'KeyM')) &&
        current &&
        shell.connected
      ) {
        event.preventDefault();
        event.stopPropagation();
        hideMakeTask();
        startComment();
      }
    },
    true,
  );

  return {
    chipOptions,
    taskMenu,
    pageOptions: { taskMenu, tasksBlocks: blocks.editor, createPicker },
    loadTasks,
    takeTasks,
    mountDescription(element, doc, label, options) {
      const editor = createPageEditor({
        element,
        doc,
        ...options,
        ...chipOptions,
        createPicker,
        label: () => label,
      });
      descriptionEditor = editor;
      return {
        destroy: () => {
          if (descriptionEditor === editor) descriptionEditor = undefined;
          editor.destroy();
          element.replaceChildren();
        },
        focus: () => editor.commands.focus('end'),
        applyAiUpdate: (update) => applyAiUpdate(editor, doc, update),
      };
    },
    get descriptionEditor() {
      return descriptionEditor;
    },
    watchSelection,
    hideMakeTask,
  };
}
