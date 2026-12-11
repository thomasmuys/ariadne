// Shared by the task view's tests: a fake host and helpers to drive the view.
import {
  descendantsOf,
  type AgentRun,
  type BulkTaskChange,
  type Calendar,
  type CalendarEvent,
  type CustomField,
  type HostEvent,
  type PageRef,
  type SavedView,
  type Sprint,
  type Task,
  type TaskLabel,
  type TaskStatus,
} from '@ariadne/contracts';
import { toBase64 } from '@ariadne/editor';
import { vi } from 'vitest';
import * as Y from 'yjs';
import { planMoveWithSubtasks } from './task-moves.ts';
import { createTasksView, type TasksViewOptions } from './tasks-view.ts';

let next = 1;
export function task(
  title: string,
  status: TaskStatus,
  position: number,
): Task {
  const n = next++;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    key: `T-${n}`,
    title,
    status,
    position,
    priority: 'none',
    dueDate: null,
    labels: [],
    kind: 'task',
    parentId: null,
    doneAt: null,
    projectId: null,
    sprintId: null,
    fieldValues: {},
    blockedBy: [],
    repeat: null,
    remindAt: null,
    fromRun: null,
    today: null,
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
  };
}

/** A fake host that keeps tasks the way the real one does. */
export function setup(
  initial: Task[],
  stored = new Map<string, string>(),
  extra: Partial<TasksViewOptions> = {},
) {
  document.body.innerHTML = '<section id="tasks" hidden></section>';
  let tasks = [...initial];
  let labels: TaskLabel[] = [];
  let sprints: Sprint[] = [];
  let fields: CustomField[] = [];
  let savedViews: SavedView[] = [];
  const calls: { method: string; params: unknown }[] = [];
  /** The tasks before each change `tasks.undoMany` can take back. */
  const undos = new Map<string, Task[]>();
  /** Trash entries: each deleted task with the tasks inside it. */
  const trashed = new Map<string, Task[]>();
  const toTrash = (ids: readonly string[]) => {
    const roots = ids.filter(
      (id) =>
        !ids.some((other) =>
          descendantsOf(tasks, other).some((t) => t.id === id),
        ),
    );
    const deleted: string[] = [];
    for (const id of roots) {
      const group = [id, ...descendantsOf(tasks, id).map((t) => t.id)];
      trashed.set(
        id,
        tasks.filter((t) => group.includes(t.id)),
      );
      deleted.push(...group);
    }
    tasks = tasks.filter((t) => !deleted.includes(t.id));
    return { deleted, trashed: roots };
  };
  const listeners = new Set<(event: HostEvent) => void>();
  let calendars: Calendar[] = [];
  let calendarEvents: CalendarEvent[] = [];
  const mounted: string[] = [];
  /** The names the description editors were given, in order. */
  const editorLabels: string[] = [];
  const errors: unknown[] = [];
  const mentioned = new Map<string, PageRef[]>();
  /** Agent runs by task. */
  const runs = new Map<string, AgentRun[]>();
  const openPage = vi.fn();
  const onTasks = vi.fn();
  const api = {
    call: async (method: string, params?: unknown) => {
      calls.push({ method, params });
      const p = params as {
        id: string;
        title: string;
        status: TaskStatus;
        index: number;
        name: string;
        color: TaskLabel['color'];
        priority?: Task['priority'];
        dueDate?: string | null;
        labels?: string[];
        kind?: Task['kind'];
        parentId?: string | null;
        projectId?: string | null;
        sprintId?: string | null;
        carryTo?: string | null;
        startDate: string;
        endDate: string;
        subtasks?: 'done' | 'open';
        fieldValues?: Record<string, string | number | null>;
        repeat?: Task['repeat'];
        remindAt?: string | null;
      };
      switch (method) {
        case 'tasks.list':
          return tasks;
        case 'taskLabels.list':
          return labels;
        case 'sprints.list':
          return sprints;
        case 'customFields.list':
        case 'customFields.create':
        case 'customFields.update':
        case 'customFields.delete': {
          const answer = customFieldCall(fields, method, params);
          fields = answer.fields;
          return answer.result;
        }
        case 'savedViews.list':
        case 'savedViews.create':
        case 'savedViews.update':
        case 'savedViews.delete': {
          const answer = savedViewCall(savedViews, method, params);
          savedViews = answer.views;
          return answer.result;
        }
        case 'sprints.create': {
          const sprint: Sprint = {
            id: `00000000-0000-4000-a000-${String(sprints.length + 1).padStart(12, '0')}`,
            name: p.name,
            startDate: p.startDate,
            endDate: p.endDate,
            closedAt: null,
          };
          sprints = [...sprints, sprint];
          return sprint;
        }
        case 'sprints.close': {
          const left = tasks.filter(
            (t) => t.sprintId === p.id && t.status !== 'done',
          );
          tasks = tasks.map((t) =>
            left.includes(t) ? { ...t, sprintId: p.carryTo ?? null } : t,
          );
          sprints = sprints.map((s) =>
            s.id === p.id ? { ...s, closedAt: '2026-12-27T17:00:00.000Z' } : s,
          );
          return {
            sprint: sprints.find((s) => s.id === p.id),
            carried: left.length,
          };
        }
        case 'taskLabels.create': {
          const label: TaskLabel = {
            id: `00000000-0000-4000-9000-${String(labels.length + 1).padStart(12, '0')}`,
            name: p.name,
            color: p.color ?? 'blue',
          };
          labels = [...labels, label];
          return label;
        }
        case 'taskLabels.update':
          labels = labels.map((l) =>
            l.id === p.id ? { ...l, color: p.color } : l,
          );
          return labels.find((l) => l.id === p.id);
        case 'taskLabels.delete':
          labels = labels.filter((l) => l.id !== p.id);
          tasks = tasks.map((t) => ({
            ...t,
            labels: t.labels.filter((l) => l !== p.id),
          }));
          return { deleted: p.id };
        case 'tasks.setFields': {
          tasks = tasks.map((t) =>
            t.id === p.id
              ? {
                  ...t,
                  ...(p.priority === undefined ? {} : { priority: p.priority }),
                  ...(p.dueDate === undefined ? {} : { dueDate: p.dueDate }),
                  ...(p.labels === undefined ? {} : { labels: p.labels }),
                  ...(p.kind === undefined ? {} : { kind: p.kind }),
                  ...(p.parentId === undefined ? {} : { parentId: p.parentId }),
                  ...(p.projectId === undefined
                    ? {}
                    : { projectId: p.projectId }),
                  ...(p.sprintId === undefined ? {} : { sprintId: p.sprintId }),
                  ...(p.repeat === undefined ? {} : { repeat: p.repeat }),
                  ...(p.remindAt === undefined ? {} : { remindAt: p.remindAt }),
                  fieldValues: withValues(t.fieldValues, p.fieldValues),
                }
              : t,
          );
          return tasks.find((t) => t.id === p.id);
        }
        case 'tasks.setBlock': {
          const link = params as {
            blockerId: string;
            blockedId: string;
            blocks: boolean;
          };
          tasks = tasks.map((t) => {
            if (t.id !== link.blockedId) return t;
            const others = t.blockedBy.filter((id) => id !== link.blockerId);
            return {
              ...t,
              blockedBy: link.blocks ? [...others, link.blockerId] : others,
            };
          });
          return tasks.find((t) => t.id === link.blockedId);
        }
        case 'tasks.create': {
          const created = {
            ...task(p.title, p.status ?? 'todo', 99),
            kind: p.kind ?? 'task',
            parentId: p.parentId ?? null,
            projectId: p.projectId ?? null,
          };
          tasks.push(created);
          return created;
        }
        case 'tasks.rename': {
          tasks = tasks.map((t) =>
            t.id === p.id ? { ...t, title: p.title } : t,
          );
          return tasks.find((t) => t.id === p.id);
        }
        case 'tasks.move': {
          const before = tasks;
          tasks = planMoveWithSubtasks(
            tasks,
            p.id,
            p.status,
            p.index,
            p.subtasks,
          );
          return tasks.filter((t, i) => t !== before[i]);
        }
        case 'tasks.delete':
          return { deleted: toTrash([p.id]).deleted };
        case 'tasks.deleteMany':
          return toTrash((params as { ids: string[] }).ids);
        case 'tasks.untrash': {
          const { ids } = params as { ids: string[] };
          if (ids.some((id) => !trashed.has(id)))
            throw new Error('That task is no longer in the trash.');
          const restored = ids.flatMap((id) => trashed.get(id) ?? []);
          for (const id of ids) trashed.delete(id);
          tasks = [...tasks, ...restored];
          return { restored };
        }
        case 'tasks.changeMany':
        case 'tasks.undoMany': {
          const answer = bulkCall(tasks, undos, method, params);
          tasks = answer.tasks;
          return answer.result;
        }
        case 'tasks.load':
          return { state: toBase64(Y.encodeStateAsUpdate(new Y.Doc())) };
        case 'tasks.update':
          return { updatedAt: '2026-12-09T00:00:00.000Z' };
        case 'tasks.mentions':
          return mentioned.get(p.id) ?? [];
        case 'runs.list':
          return runs.get((params as { taskId: string }).taskId) ?? [];
        case 'calendars.list':
          return calendars;
        case 'calendars.events':
          return calendarEvents;
        case 'calendars.add': {
          const added: Calendar = {
            id: `00000000-0000-4000-b000-${String(calendars.length + 1).padStart(12, '0')}`,
            name: 'Work',
            site: new URL((params as { url: string }).url).hostname,
            hasLink: true,
            color: 'red',
            shown: true,
            syncedAt: '2026-12-10T09:00:00.000Z',
            problem: null,
          };
          calendars = [...calendars, added];
          return added;
        }
        case 'calendars.remove':
          calendars = calendars.filter((c) => c.id !== p.id);
          return null;
        case 'calendars.update':
          calendars = calendars.map((c) =>
            c.id === p.id ? { ...c, ...(params as Partial<Calendar>) } : c,
          );
          return calendars.find((c) => c.id === p.id);
      }
      throw new Error(`unexpected ${method}`);
    },
    onHostEvent: (l: (event: HostEvent) => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  const root = document.querySelector<HTMLElement>('#tasks')!;
  const view = createTasksView({
    root,
    api: api as never,
    onError: (error) => errors.push(error),
    openPage,
    onTasks,
    storage: {
      getItem: (key) => stored.get(key) ?? null,
      setItem: (key, value) => void stored.set(key, value),
    },
    mountEditor: (element, doc, label) => {
      const text = doc.getText('test');
      mounted.push(element.className);
      editorLabels.push(label);
      element.textContent = text.toString();
      return {
        destroy: () => {
          mounted.pop();
          element.replaceChildren();
        },
        focus: () => {},
        applyAiUpdate: (update) => Y.applyUpdate(doc, update),
      };
    },
    ...extra,
  });
  const rows = (status: TaskStatus) =>
    [
      ...root.querySelectorAll<HTMLLIElement>(
        `[data-status="${status}"] li.task`,
      ),
    ].map((li) => li.querySelector<HTMLTextAreaElement>('.task-title')!.value);
  const rowOf = (title: string) =>
    [...root.querySelectorAll<HTMLLIElement>('li.task')].find(
      (li) =>
        li.querySelector<HTMLTextAreaElement>('.task-title')!.value === title,
    )!;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const cards = (status: TaskStatus) =>
    [
      ...root.querySelectorAll<HTMLElement>(
        `.task-column[data-status="${status}"] .task-card-title`,
      ),
    ].map((span) => span.textContent);
  const cardOf = (title: string) =>
    [...root.querySelectorAll<HTMLLIElement>('li.task-card')].find(
      (li) => li.querySelector('.task-card-title')!.textContent === title,
    )!;
  return {
    cards,
    cardOf,
    stored,
    api,
    root,
    view,
    calls,
    errors,
    rows,
    rowOf,
    settle,
    mounted,
    editorLabels,
    emit: (event: HostEvent) => {
      for (const l of listeners) l(event);
    },
    setTasks: (list: Task[]) => (tasks = list),
    setLabels: (list: TaskLabel[]) => (labels = list),
    setSprints: (list: Sprint[]) => (sprints = list),
    setFields: (list: CustomField[]) => (fields = list),
    setSavedViews: (list: SavedView[]) => (savedViews = list),
    setCalendars: (list: Calendar[], events: CalendarEvent[]) => {
      calendars = list;
      calendarEvents = events;
    },
    savedViews: () => savedViews,
    mentioned,
    runs,
    openPage,
    onTasks,
  };
}

/** `values` with `change` applied; null clears a field. */
function withValues(
  values: Task['fieldValues'],
  change: Record<string, string | number | null> = {},
): Task['fieldValues'] {
  const next = { ...values };
  for (const [id, value] of Object.entries(change)) {
    if (value === null) delete next[id];
    else next[id] = value;
  }
  return next;
}

/** Changes, undoes and deletes several tasks, as the host does. */
function bulkCall(
  tasks: Task[],
  undos: Map<string, Task[]>,
  method: string,
  params: unknown,
): { tasks: Task[]; result: unknown } {
  const {
    ids = [],
    change,
    undo,
  } = params as {
    ids?: string[];
    change?: BulkTaskChange;
    undo?: string;
  };
  if (method === 'tasks.undoMany') {
    const before = undos.get(undo ?? '');
    if (!before) throw new Error('That change can no longer be undone.');
    return { tasks: before, result: {} };
  }
  let next = tasks;
  for (const id of ids) {
    if (change?.field === 'status') {
      next = planMoveWithSubtasks(next, id, change.status, 99, 'open');
      continue;
    }
    next = next.map((t) => {
      if (t.id !== id || !change) return t;
      if (change.field === 'priority')
        return { ...t, priority: change.priority };
      if (change.field === 'dueDate') return { ...t, dueDate: change.dueDate };
      if (change.field === 'project')
        return { ...t, projectId: change.projectId };
      if (change.field === 'today')
        return {
          ...t,
          today: change.on ? { day: change.day, position: 0 } : null,
        };
      const others = t.labels.filter((l) => l !== change.labelId);
      return { ...t, labels: change.on ? [...others, change.labelId] : others };
    });
  }
  const key = `00000000-0000-4000-9000-${String(undos.size).padStart(12, '0')}`;
  undos.set(key, tasks);
  return {
    tasks: next,
    result: { changed: next.filter((t, i) => t !== tasks[i]), undo: key },
  };
}

/** The fake host's answer to a `customFields.*` call, and the fields after. */
function customFieldCall(
  fields: CustomField[],
  method: string,
  params: unknown,
): { fields: CustomField[]; result: unknown } {
  const p = params as {
    id: string;
    projectId: string;
    name?: string;
    type: CustomField['type'];
    choices?: (string | { id?: string; name: string })[];
  };
  const id = (n: number, tag: string) =>
    `00000000-0000-4000-${tag}-${String(n).padStart(12, '0')}`;
  let made = fields.flatMap((f) => f.choices).length;
  const choices = (list: typeof p.choices = []) =>
    list.map((c) =>
      typeof c === 'string'
        ? { id: id(++made, 'd000'), name: c }
        : { id: c.id ?? id(++made, 'd000'), name: c.name },
    );
  switch (method) {
    case 'customFields.create': {
      const field: CustomField = {
        id: id(fields.length + 1, 'b000'),
        projectId: p.projectId,
        name: p.name ?? '',
        type: p.type,
        choices: choices(p.choices),
      };
      return { fields: [...fields, field], result: field };
    }
    case 'customFields.update': {
      const next = fields.map((f) =>
        f.id === p.id
          ? {
              ...f,
              name: p.name ?? f.name,
              choices: p.choices ? choices(p.choices) : f.choices,
            }
          : f,
      );
      return { fields: next, result: next.find((f) => f.id === p.id) };
    }
    case 'customFields.delete':
      return {
        fields: fields.filter((f) => f.id !== p.id),
        result: { deleted: p.id },
      };
    default:
      return { fields, result: fields };
  }
}

/** The fake host's answer to a `savedViews.*` call, and the views after. */
function savedViewCall(
  views: SavedView[],
  method: string,
  params: unknown,
): { views: SavedView[]; result: unknown } {
  const p = (params ?? {}) as Partial<SavedView> & { id: string };
  if (
    p.name !== undefined &&
    views.some((v) => v.name === p.name && v.id !== p.id)
  ) {
    throw new Error(`bad_request: There is already a view named ${p.name}.`);
  }
  switch (method) {
    case 'savedViews.create': {
      const view: SavedView = {
        id: `00000000-0000-4000-e000-${String(views.length + 1).padStart(12, '0')}`,
        projectId: p.projectId ?? null,
        name: p.name ?? '',
        settings: p.settings!,
      };
      return { views: [...views, view], result: view };
    }
    case 'savedViews.update': {
      const next = views.map((v) =>
        v.id === p.id
          ? { ...v, name: p.name ?? v.name, settings: p.settings ?? v.settings }
          : v,
      );
      return { views: next, result: next.find((v) => v.id === p.id) };
    }
    case 'savedViews.delete':
      return {
        views: views.filter((v) => v.id !== p.id),
        result: { deleted: p.id },
      };
    default:
      return { views, result: views };
  }
}

/** Fires a drag event at `target` with the pointer at height `y`. */
export function drag(type: string, target: Element, y = 0): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { clientY: y, dataTransfer: null });
  target.dispatchEvent(event);
  return event;
}

/** Gives each card a height of 20px, stacked from the top of its column. */
export function stackCards(root: HTMLElement): void {
  for (const list of root.querySelectorAll('.task-column ul')) {
    [...list.querySelectorAll<HTMLElement>('li.task-card')].forEach((li, i) => {
      li.getBoundingClientRect = () =>
        ({ top: i * 20, height: 20, bottom: i * 20 + 20 }) as DOMRect;
    });
  }
}

/** Presses Space on the status circle in `row`, which finishes or reopens it. */
export function pressStatus(row: Element): void {
  const mark = row.querySelector<HTMLElement>('.task-status-mark')!;
  mark.focus();
  mark.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
}
