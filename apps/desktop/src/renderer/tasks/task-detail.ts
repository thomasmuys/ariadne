import {
  childrenOf,
  placementProblem,
  progressOf,
  type PageRef,
  type Task,
  type TaskStatus,
} from '@ariadne/contracts';
import type { LabelPicker } from '../label-picker.ts';
import { openLinksOnClick } from '../link-clicks.ts';
import { createRunLinks } from '../runs/run-links.ts';
import { createTaskBlocks } from './parts/task-blocks.ts';
import { createReminderField, reminderDrafts } from './task-reminder.ts';
import { createRepeatField, type PendingRepeats } from './parts/task-repeat.ts';
import { createTaskCodeLinks } from './parts/task-code-links.ts';
import {
  createTaskProperties,
  type TaskProperties,
} from './parts/task-properties.ts';
import type { StarButton } from '../shortcuts.ts';
import {
  createTaskDescriptions,
  type MountEditor,
  type TaskDescriptions,
} from './task-descriptions.ts';
import type { TaskControls } from './task-controls.ts';
import { statusMark, statusPicker } from '../task-marks/task-marks.ts';
import { isFiltered } from './task-fields.ts';
import type { TaskFocus, TasksContext } from './tasks-context.ts';
import { keepOnOneLine, showSaveState } from '../view-head.ts';
import { sprintPicker } from '../sprints/sprint-field.ts';
import { createTaskTime } from '../time/task-time.ts';
import { createTaskActivity } from '../task-activity/task-activity.ts';
import { el } from '../dom.ts';
import { icon } from '../icons.ts';
import { latestAnswer } from '../latest-answer.ts';
import type { ShowNotice } from '../notice.ts';
import { isCommentKey } from '../comment-key.ts';
import { createTodayButton } from '../today/today-toggle.ts';

export interface TaskDetailOptions {
  context: TasksContext;
  controls: TaskControls;
  picker: LabelPicker;
  /** Shows a description, or a comment in its activity, in an editor. */
  mountEditor: MountEditor;
  /** Says a comment was deleted, with its Undo. */
  notify?: ShowNotice | undefined;
  /** Stars the open task; shown next to its title. */
  starButton?: StarButton | undefined;
  /** Called with the task shown, or undefined when it closes. */
  onTaskShown?: ((id: string | undefined) => void) | undefined;
  /** Opens a page that mentions the open task. */
  openPage(id: string): void;
  /** Opens the new run form for a task. Without it, runs are not shown. */
  startRun?: ((task: Task) => void) | undefined;
  /** Opens one of the task's runs. */
  openRun?: ((id: string) => void) | undefined;
  /** Shows the list (true) or hides it while a task is open (false). */
  showList(shown: boolean): void;
  /** Puts focus back in the list after closing task `was`. */
  focusList(was: string | undefined): void;
}

export type { TaskFocus } from './tasks-context.ts';

export interface TaskDetail {
  readonly element: HTMLElement;
  readonly descriptions: TaskDescriptions;
  /**
   * Shows a task's title, status and description in place of the list, with
   * the description focused, the title for `title` (a new task) or the box
   * to comment for `comment`.
   */
  open(id: string, focus?: TaskFocus): Promise<void>;
  /** Back to the list. The description is saved on its way out. */
  close(): void;
  /** Draws the open task's key, title and status. */
  renderHead(): void;
  /** Draws the open task's fields and subtasks. */
  renderFields(): void;
  /** Fetches and shows the pages that mention the open task. */
  loadMentions(): Promise<void>;
  /** Fetches the open task's runs and time again, after a reconnect. */
  catchUp(): Promise<void>;
  /** The open task's properties, for Ctrl+K and the host's coming and going. */
  readonly properties: Pick<TaskProperties, 'commands' | 'setConnected'>;
}

/** True when a new task could go inside `task`. */
function canHoldTasks(tasks: readonly Task[], task: Task): boolean {
  const probe = '00000000-0000-4000-8000-000000000000';
  return (
    placementProblem(
      [...tasks, { id: probe, key: 'T-0', kind: 'task', parentId: null }],
      probe,
      { kind: 'task', parentId: task.id },
    ) === undefined
  );
}

/** A row for a task inside the open one: status circle, key and title. */
function subtaskRow(
  child: Task,
  {
    context,
    controls,
    open: openChild,
  }: { context: TasksContext; controls: TaskControls; open: () => void },
): HTMLLIElement {
  const item = el('li');
  item.dataset.status = child.status;
  const status = statusMark(child, (to) => context.move(child.id, to));
  status.dataset.focusKey = `sub:${child.id}:status`;
  const open = el('button', { type: 'button' });
  open.className = 'task-subtask-open';
  open.dataset.focusKey = `sub:${child.id}:open`;
  const key = el('span', { className: 'task-key', textContent: child.key });
  const title = el('span', { textContent: child.title || 'Untitled' });
  open.append(key, title);
  open.addEventListener('click', openChild);
  item.append(status, open, ...controls.treeBadges(child, false));
  return item;
}

/**
 * One open task: its title, status, fields, the tasks inside it, its
 * blocking links, its description, the commits and pull requests that
 * mention its key, the pages that mention it and its activity.
 */
export function createTaskDetail({
  context,
  controls,
  picker,
  mountEditor,
  notify,
  starButton,
  onTaskShown,
  openPage,
  startRun,
  openRun = () => {},
  showList,
  focusList,
}: TaskDetailOptions): TaskDetail {
  const { api, onError, run, typing } = context;
  const detail = el('article');
  detail.className = 'task-detail';
  detail.hidden = true;
  const back = el('button', { type: 'button' });
  back.className = 'task-back quiet small with-icon';
  back.append(icon('back'), 'Tasks');
  const detailKey = el('span', { className: 'task-key' });
  const detailTitle = el('textarea', {
    className: 'doc-title task-detail-title',
  });
  keepOnOneLine(detailTitle);
  detailTitle.placeholder = 'Untitled';
  detailTitle.maxLength = 500;
  detailTitle.dataset.focusKey = 'detail:title';
  const detailStatus = statusPicker('field small');
  detailStatus.dataset.focusKey = 'detail:status';
  const saveState = el('span', { className: 'save-status' });
  saveState.setAttribute('role', 'status');
  // Back and key on the left, the rest on the right; the title wraps below.
  const meta = el('div');
  meta.className = 'view-meta';
  meta.append(back, detailKey);
  const actions = el('div');
  actions.className = 'view-actions';
  actions.append(saveState);
  if (starButton) actions.append(starButton.element);
  const todayButton = createTodayButton(context);
  actions.append(todayButton.element, detailStatus);
  const head = el('header');
  head.className = 'view-head';
  head.append(meta, actions);
  // Priority, due date and labels of the open task.
  const detailFields = el('div', {
    className: 'task-fields task-detail-fields',
  });
  // Its project's task properties, as a database row's (#1162).
  const properties = createTaskProperties({
    api,
    showError: onError,
    notify: notify ?? (() => undefined),
    onLeave: () => detailTitle.focus(),
  });
  // The tasks inside the open one, with a field to add more.
  const subtasks = el('section');
  subtasks.className = 'task-subtasks';
  const subtasksHead = el('div', { className: 'task-subtasks-head' });
  const subtasksLabel = el('h2', { id: 'task-subtasks-label' });
  const subtasksProgress = el('progress', { className: 'task-progress-bar' });
  subtasksHead.append(subtasksLabel, subtasksProgress);
  const subtasksList = el('ul');
  subtasksList.setAttribute('aria-labelledby', subtasksLabel.id);
  const addSubtask = el('input', {
    className: 'new-subtask field',
    maxLength: 500,
  });
  addSubtask.dataset.focusKey = 'detail:add-subtask';
  subtasks.append(subtasksHead, subtasksList, addSubtask);
  // The tasks that block the open one, and those it blocks.
  const blocks = createTaskBlocks(context);
  const pendingRepeats: PendingRepeats = new Map();
  const reminders = reminderDrafts();
  const descriptionLabel = el('h2', { textContent: 'Description' });
  const editorHost = el('div', { className: 'task-description' });
  openLinksOnClick(
    editorHost,
    (url) => void api.openWebLink(url).catch(onError),
  );
  // The pages that mention the open task with a chip.
  const mentions = el('section');
  mentions.className = 'task-mentions';
  mentions.hidden = true;
  const mentionsLabel = el('h2', { textContent: 'Mentioned in' });
  const mentionsList = el('ul');
  mentions.append(mentionsLabel, mentionsList);
  // Agent runs started from the open task, and a button to start one.
  const runs = el('section');
  runs.className = 'task-runs';
  runs.hidden = !startRun;
  const runsHead = el('div', { className: 'task-runs-head' });
  const runsLabel = el('h2', { textContent: 'Agent runs' });
  const startButton = el('button', {
    type: 'button',
    className: 'task-run-start',
    textContent: 'Start run…',
  });
  startButton.dataset.focusKey = 'detail:start-run';
  runsHead.append(runsLabel, startButton);
  const runsHint = el('p', {
    className: 'hint task-runs-hint',
    id: 'task-runs-hint',
  });
  const runLinks = createRunLinks({
    api,
    openRun,
    label: 'Runs for this task',
    empty: 'No runs yet.',
  });
  runs.append(runsHead, runsHint, runLinks.element);
  startButton.addEventListener('click', () => {
    const task = context.tasks.find((t) => t.id === context.openId);
    if (task && !startButton.disabled) startRun?.(task);
  });
  // Commits and pull requests that mention the open task's key.
  const codeLinks = createTaskCodeLinks({ api, onError });
  const time = createTaskTime({
    api,
    onError,
    announce: (text) => context.announce(text),
  });
  const activity = createTaskActivity({
    api,
    mountEditor,
    notify,
    onError,
    openRun,
    // Tasks whose blocking links point at this one: their changes show here too.
    related: (id) => [
      ...(context.tasks.find((t) => t.id === id)?.blockedBy ?? []),
      ...context.tasks.filter((t) => t.blockedBy.includes(id)).map((t) => t.id),
    ],
  });
  detail.append(
    head,
    detailTitle,
    detailFields,
    properties.element,
    subtasks,
    blocks.element,
    descriptionLabel,
    editorHost,
    time.element,
    runs,
    mentions,
    codeLinks.element,
    activity.element,
  );

  const descriptions = createTaskDescriptions({
    api,
    mountEditor: (doc, id) => {
      const key = context.tasks.find((t) => t.id === id)?.key;
      return mountEditor(
        editorHost,
        doc,
        key ? `Description of ${key}` : 'Task description',
      );
    },
    onSaveState: (state) => showSaveState(saveState, state),
    onError,
  });

  addSubtask.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    const title = addSubtask.value.trim();
    const parentId = context.openId;
    if (!title || !parentId) return;
    event.preventDefault();
    addSubtask.value = '';
    api.call('tasks.create', { title, parentId }).then(
      (task) => {
        context.changes.drop();
        context.tasks = [
          ...context.tasks.filter((t) => t.id !== task.id),
          task,
        ];
        if (isFiltered(context.filters)) context.pinned.add(task.id);
        context.announce(
          `Added ${task.key} to ${
            context.tasks.find((t) => t.id === parentId)?.key ?? 'the task'
          }.`,
        );
        context.render();
      },
      (error: unknown) => {
        // Give the text back, so nothing typed is lost.
        if (!addSubtask.value) addSubtask.value = title;
        context.announce('Could not add the subtask.');
        onError(error);
        run(context.refresh());
      },
    );
  });

  const mentionLists = latestAnswer();

  async function loadMentions(): Promise<void> {
    const asked = mentionLists.ask();
    const id = context.openId;
    if (!id) return showMentions([]);
    let pages: PageRef[];
    try {
      pages = await api.call('tasks.mentions', { id });
    } catch {
      // The host went away: keep what is shown; reconnecting refreshes it.
      return;
    }
    if (asked.stale() || context.openId !== id) return;
    showMentions(pages);
  }

  function showMentions(pages: readonly PageRef[]): void {
    mentions.hidden = pages.length === 0;
    mentionsList.replaceChildren(
      ...pages.map(({ id, title }) => {
        const item = el('li');
        const button = el('button');
        button.type = 'button';
        button.textContent = title || 'Untitled';
        button.addEventListener('click', () => openPage(id));
        item.append(button);
        return item;
      }),
    );
  }

  async function openTask(id: string, focus?: TaskFocus): Promise<void> {
    context.openId = id;
    showList(false);
    detail.hidden = false;
    picker.close(false);
    renderDetail();
    renderDetailFields();
    starButton?.show(id);
    onTaskShown?.(id);
    // Whatever another task showed goes at once; this one's list follows.
    showMentions([]);
    run(loadMentions());
    run(codeLinks.show(id));
    const task = context.tasks.find((t) => t.id === id);
    run(time.show(id, task?.key));
    run(activity.show(id, task?.key));
    // With the run whose plan made it, if one did.
    const madeFrom = task?.fromRun;
    const runsOf = madeFrom ? { taskId: id, madeFrom } : { taskId: id };
    if (startRun) run(runLinks.show(runsOf).catch(() => {}));
    try {
      await descriptions.open(id);
    } catch (error) {
      if (context.openId === id) closeTask();
      throw error;
    }
    if (context.openId !== id || descriptions.openId !== id) return;
    if (focus === 'title') detailTitle.focus();
    else if (focus === 'comment') activity.startComment();
    else descriptions.focus();
  }

  function closeTask(): void {
    const was = context.openId;
    // Escape hides the title before its blur runs: store what was typed now.
    if (was && document.activeElement === detailTitle) {
      typing.set(was, detailTitle.value);
      controls.commitTitle(was);
    }
    context.openId = undefined;
    picker.close(false);
    properties.show(undefined);
    mentionLists.drop();
    showMentions([]);
    run(codeLinks.show(undefined));
    run(time.show(undefined));
    run(activity.show(undefined));
    run(runLinks.show(undefined));
    detail.hidden = true;
    showList(true);
    starButton?.show(undefined);
    onTaskShown?.(undefined);
    run(descriptions.close());
    focusList(was);
  }

  back.addEventListener('click', closeTask);
  detail.addEventListener('keydown', (event) => {
    // Escape in the title or status goes back; in the text it stays put.
    if (event.key === 'Escape' && !editorHost.contains(event.target as Node)) {
      event.preventDefault();
      closeTask();
    } else if (isCommentKey(event)) {
      event.preventDefault();
      activity.startComment();
    }
  });
  detailTitle.addEventListener('input', () => {
    if (context.openId) typing.set(context.openId, detailTitle.value);
  });
  detailTitle.addEventListener('blur', () => {
    if (!context.openId) return;
    typing.set(context.openId, detailTitle.value);
    controls.commitTitle(context.openId);
  });
  detailTitle.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      descriptions.focus();
    }
  });
  detailStatus.addEventListener('change', () => {
    const task = context.tasks.find((t) => t.id === context.openId);
    if (task) context.move(task.id, detailStatus.value as TaskStatus);
  });

  function renderDetail(): void {
    if (!context.openId) return;
    const task = context.tasks.find((t) => t.id === context.openId);
    if (!task) return;
    detailKey.textContent = task.key;
    detailTitle.setAttribute('aria-label', `${task.key} title`);
    detailStatus.setAttribute('aria-label', `${task.key} status`);
    // Never overwrite what the user is typing.
    if (document.activeElement !== detailTitle) {
      detailTitle.value = typing.get(task.id) ?? task.title;
    }
    detailStatus.value = task.status;
    todayButton.draw(task);
  }

  /** The open task's own fields, each with a name; its properties follow. */
  function renderDetailFields(): void {
    const task = context.openId
      ? context.tasks.find((t) => t.id === context.openId)
      : undefined;
    properties.show(task);
    if (!task) {
      detailFields.replaceChildren();
      return;
    }
    renderRunStart(task);
    const { priority, due, labelButton } = controls.fieldControls(
      task,
      'detail',
    );
    const named = (text: string, control: HTMLElement) => {
      const label = el('label');
      const name = el('span', { textContent: text });
      label.append(name, control);
      return label;
    };
    const labelsField = el('div', { className: 'task-labels-field' });
    const labelsName = el('span', { textContent: 'Labels' });
    labelsField.append(labelsName, labelButton);
    const { kind, parent } = controls.treeControls(task, 'detail');
    detailFields.replaceChildren(
      named('Project', controls.projectPicker(task)),
      named('Type', kind),
      named('Parent', parent),
      // An epic spans sprints; its tasks go in them instead.
      ...(task.kind === 'epic'
        ? []
        : [named('Sprint', sprintPicker(context, task))]),
      named('Priority', priority),
      named('Due', due),
      createRepeatField({
        task,
        today: context.today,
        pending: pendingRepeats,
        save: (repeat, done) => context.setFields(task, { repeat }, done),
      }),
      createReminderField({
        task,
        now: () => new Date(),
        drafts: reminders,
        save: (remindAt, done) => context.setFields(task, { remindAt }, done),
      }),
      labelsField,
    );
    renderSubtasks(task);
    blocks.render(task);
  }

  /**
   * Whether a run can start from the task: it needs a project with a linked
   * folder, since Claude Code works in one. Says why not when it can't.
   */
  function renderRunStart(task: Task): void {
    const project = context.projects().find((p) => p.id === task.projectId);
    const archived = context
      .archivedProjects()
      .some((p) => p.id === task.projectId);
    const why = archived
      ? 'Its project is archived. Restore it in Projects to start a run.'
      : !project
        ? 'Put this task in a project with a linked folder to start a run.'
        : project.folders.length === 0
          ? `Link a folder to ${project.name} to start a run.`
          : '';
    startButton.disabled = why !== '';
    runsHint.textContent = why;
    runsHint.hidden = why === '';
    if (why) startButton.setAttribute('aria-describedby', runsHint.id);
    else startButton.removeAttribute('aria-describedby');
  }

  /** The tasks inside the open one, their progress and the field to add more. */
  function renderSubtasks(task: Task): void {
    const { tasks } = context;
    // In the order they were added, so a ticked one stays under the pointer.
    const number = (t: Task) => Number(t.key.slice(2));
    const children = childrenOf(tasks, task.id).sort(
      (a, b) => number(a) - number(b),
    );
    const { done, total } = progressOf(tasks, task.id);
    const holds = canHoldTasks(tasks, task);
    subtasks.hidden = total === 0 && !holds;
    const noun = task.kind === 'epic' ? 'Tasks' : 'Subtasks';
    subtasksLabel.textContent =
      total > 0 ? `${noun} (${done} of ${total} done)` : noun;
    subtasksProgress.hidden = total === 0;
    subtasksProgress.max = Math.max(total, 1);
    subtasksProgress.value = done;
    subtasksProgress.setAttribute(
      'aria-label',
      `${done} of ${total} ${noun.toLowerCase()} done`,
    );
    addSubtask.hidden = !holds;
    addSubtask.placeholder =
      task.kind === 'epic'
        ? 'Add a task to this epic and press Enter'
        : 'Add a subtask and press Enter';
    addSubtask.setAttribute(
      'aria-label',
      task.kind === 'epic'
        ? `New task in ${task.key}`
        : `New subtask of ${task.key}`,
    );
    subtasksList.replaceChildren(
      ...children.map((child) =>
        subtaskRow(child, {
          context,
          controls,
          open: () => run(openTask(child.id)),
        }),
      ),
    );
  }

  return {
    element: detail,
    descriptions,
    open: openTask,
    close: closeTask,
    renderHead: renderDetail,
    renderFields: renderDetailFields,
    loadMentions,
    properties,
    catchUp: async () => {
      properties.refresh();
      await time.refresh();
      await activity.refresh();
      if (context.openId && startRun) await runLinks.refresh();
    },
  };
}
