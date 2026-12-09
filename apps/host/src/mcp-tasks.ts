import {
  childrenOf,
  descendantsOf,
  DUE_FILTERS,
  localDay,
  matchesDue,
  matchesPriority,
  MAX_TASK_LABELS,
  PAGE_CONTENT_FIELD,
  PRIORITY_FILTERS,
  progressOf,
  SubtasksOnDone,
  TaskDueDate,
  TaskKind,
  TaskLabelName,
  TaskPriority,
  TaskStatus,
  TaskTitle,
  type Task,
} from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as Y from 'yjs';
import { z } from 'zod';
import { AGENT_ORIGIN } from './origins.ts';
import {
  fromMarkdown,
  MarkdownError,
  pageLinkMarkdown,
  toMarkdown,
} from './markdown.ts';
import { pageText } from './search.ts';
import type { PageStore } from './pages.ts';
import { TaskError, type TaskStore } from './tasks.ts';

/** Largest description one call may write. */
const MAX_MARKDOWN = 200_000;

const text = (value: string) => ({
  content: [{ type: 'text' as const, text: value }],
});
const failure = (message: string) => ({ ...text(message), isError: true });

/** How an agent names a task: its key (`T-12`) or its id. */
const TaskRef = z
  .string()
  .min(1)
  .max(64)
  .describe('The task key, such as T-12, or its id');

const STATUS_LABEL: Record<TaskStatus, string> = {
  todo: 'To do',
  doing: 'Doing',
  done: 'Done',
};

/**
 * Priority, due date, labels, parent and progress as `priority: high, due:
 * 2026-12-11, labels: Bug, UI, parent: T-3, subtasks: 2 of 4 done`.
 */
function fieldsText(
  task: Task,
  labelNames: ReadonlyMap<string, string>,
  all: readonly Task[] = [],
): string {
  const parts: string[] = [];
  if (task.priority !== 'none') parts.push(`priority: ${task.priority}`);
  if (task.dueDate) parts.push(`due: ${task.dueDate}`);
  const labels = task.labels.map((id) => labelNames.get(id)).filter(Boolean);
  if (labels.length > 0) parts.push(`labels: ${labels.join(', ')}`);
  const parent = task.parentId && all.find((t) => t.id === task.parentId);
  if (parent) parts.push(`parent: ${parent.key}`);
  const { done, total } = progressOf(all, task.id);
  if (total > 0) {
    parts.push(
      `${task.kind === 'epic' ? 'tasks' : 'subtasks'}: ${done} of ${total} done`,
    );
  }
  return parts.join(', ');
}

function line(
  task: Task,
  labelNames: ReadonlyMap<string, string>,
  all: readonly Task[],
): string {
  const fields = fieldsText(task, labelNames, all);
  return `- ${task.key} [${task.status}${task.kind === 'epic' ? ', epic' : ''}] ${
    task.title || 'Untitled'
  }${fields ? ` {${fields}}` : ''} (id: ${task.id})`;
}

/** Open tasks inside `task`, as `T-5, T-6`, for a parent that moved to Done. */
function openInside(task: Task, all: readonly Task[]): Task[] {
  return descendantsOf(all, task.id).filter((t) => t.status !== 'done');
}

const DueDateArg = TaskDueDate.nullable()
  .optional()
  .describe('Due day as YYYY-MM-DD, or null to clear it');
const LabelsArg = z
  .array(TaskLabelName)
  .max(MAX_TASK_LABELS)
  .optional()
  .describe(
    'Label names; replaces all its labels. Labels that do not exist yet are created. [] removes them all.',
  );

/** Finds a task by key (any case, `T-01` works too) or id. */
export function findTask(tasks: TaskStore, ref: string): Task {
  const wanted = ref.trim();
  const key = /^t-(\d+)$/i.exec(wanted);
  if (key) {
    const handle = `T-${Number(key[1])}`;
    const task = tasks.list().find((t) => t.key === handle);
    if (task) return task;
  } else {
    try {
      return tasks.get(wanted);
    } catch (error) {
      if (!(error instanceof TaskError)) throw error;
    }
  }
  throw new TaskError(`No task ${wanted}`);
}

/** A title on one line, as tasks show it. */
const Title = TaskTitle.transform((title) =>
  title.replace(/\s+/g, ' ').trim(),
).pipe(z.string().min(1, 'Give the task a title.'));

/**
 * Task tools for agents. Every write goes through TaskStore with the AI
 * origin, so open apps update at once and know an agent made the change.
 */
export function registerTaskTools(
  server: McpServer,
  tasks: TaskStore,
  pages: Pick<PageStore, 'taskMentions'>,
): void {
  const guard =
    <A>(run: (args: A) => ReturnType<typeof text>) =>
    (args: A) => {
      try {
        return run(args);
      } catch (error) {
        if (error instanceof TaskError || error instanceof MarkdownError) {
          return failure(error.message);
        }
        throw error;
      }
    };

  const description = (id: string, render: (doc: Y.Doc) => string) => {
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, tasks.load(id));
      return render(doc);
    } finally {
      doc.destroy();
    }
  };

  const labelNames = () =>
    new Map(tasks.labels().map((label) => [label.id, label.name]));

  /** Label names as ids; new ones are created. Call before other writes. */
  const labelIds = (names: string[] | undefined) =>
    names?.map((name) => tasks.createLabel(name, undefined, AGENT_ORIGIN).id);

  /** Sets fields given by an agent. */
  const setFields = (
    task: Task,
    fields: {
      priority?: TaskPriority | undefined;
      dueDate?: string | null | undefined;
      labels?: string[] | undefined;
      kind?: TaskKind | undefined;
      parentId?: string | null | undefined;
    },
  ): Task => {
    if (Object.values(fields).every((value) => value === undefined))
      return task;
    return tasks.setFields(task.id, fields, AGENT_ORIGIN);
  };

  server.registerTool(
    'list_tasks',
    {
      title: 'List tasks',
      description:
        'List tasks with their key, status, priority, due date, labels, parent, subtask progress and id, in board order. Epics are marked. By default only open tasks (to do and doing). Filter by priority, due date, label, or by the epic or task they sit in.',
      inputSchema: {
        status: z
          .enum(['open', 'all', ...TaskStatus.options])
          .optional()
          .describe('open (the default), all, todo, doing or done'),
        priority: z
          .enum(PRIORITY_FILTERS)
          .optional()
          .describe(
            'Only tasks of this priority or higher; none lists those without one',
          ),
        due: z
          .enum(DUE_FILTERS)
          .optional()
          .describe(
            'overdue (past due, not done), today, week (due this Monday to Sunday), later (after this week) or none (no due date)',
          ),
        label: z
          .string()
          .max(40)
          .optional()
          .describe('Only tasks with this label'),
        inside: TaskRef.optional().describe(
          'Only tasks inside this epic or task (key or id), at any depth',
        ),
      },
      annotations: { readOnlyHint: true },
    },
    guard(
      ({
        status = 'open',
        priority = 'any',
        due = 'any',
        label,
        inside,
      }: {
        status?: 'open' | 'all' | TaskStatus | undefined;
        priority?: (typeof PRIORITY_FILTERS)[number] | undefined;
        due?: (typeof DUE_FILTERS)[number] | undefined;
        label?: string | undefined;
        inside?: string | undefined;
      }) => {
        const names = labelNames();
        const all = tasks.list();
        const within = inside
          ? new Set(
              descendantsOf(all, findTask(tasks, inside).id).map((t) => t.id),
            )
          : undefined;
        const today = localDay();
        let labelId: string | undefined;
        if (label !== undefined) {
          labelId = tasks.findLabel(label)?.id;
          if (!labelId) return text(`There is no label called “${label}”.`);
        }
        const filtered =
          priority !== 'any' ||
          due !== 'any' ||
          labelId !== undefined ||
          within !== undefined;
        const shown = all.filter(
          (task) =>
            (status === 'all'
              ? true
              : status === 'open'
                ? task.status !== 'done'
                : task.status === status) &&
            matchesPriority(task.priority, priority) &&
            matchesDue(task, due, today) &&
            (labelId === undefined || task.labels.includes(labelId)) &&
            (within === undefined || within.has(task.id)),
        );
        if (shown.length === 0) {
          if (filtered) return text('No tasks match those filters.');
          return text(
            status === 'all'
              ? 'There are no tasks yet.'
              : `No ${status} tasks.`,
          );
        }
        const lines = shown.map((task) => line(task, names, all)).join('\n');
        // Due dates mean little to an agent that does not know the day.
        const dated = due !== 'any' || shown.some((task) => task.dueDate);
        return text(dated ? `Today is ${today}.\n${lines}` : lines);
      },
    ),
  );

  server.registerTool(
    'search_tasks',
    {
      title: 'Search tasks',
      description:
        'Find tasks by key (T-12) or by words in their title or description. Every word must match.',
      inputSchema: {
        query: z.string().min(1).max(200),
        limit: z.number().int().min(1).max(50).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    ({ query, limit = 10 }) => {
      // A key finds exactly that task, not T-10 to T-19 as well.
      if (/^\s*t-\d+\s*$/i.test(query)) {
        try {
          return text(line(findTask(tasks, query), labelNames(), tasks.list()));
        } catch (error) {
          if (error instanceof TaskError) {
            return text(`No tasks match “${query}”.`);
          }
          throw error;
        }
      }
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      const hits: Task[] = [];
      const all = tasks.list();
      for (const task of all) {
        // Descriptions are read only when the key and title are not enough.
        const short = `${task.key} ${task.title}`.toLowerCase();
        const rest = words.filter((word) => !short.includes(word));
        if (rest.length > 0) {
          const body = description(task.id, pageText).toLowerCase();
          if (!rest.every((word) => body.includes(word))) continue;
        }
        hits.push(task);
        if (hits.length >= limit) break;
      }
      if (hits.length === 0) return text(`No tasks match “${query}”.`);
      const names = labelNames();
      return text(hits.map((task) => line(task, names, all)).join('\n'));
    },
  );

  server.registerTool(
    'read_task',
    {
      title: 'Read task',
      description:
        'Read a task: its key, title, status, priority, due date, labels and parent, its description as Markdown, the tasks inside it, and the pages that mention it.',
      inputSchema: { task: TaskRef },
      annotations: { readOnlyHint: true },
    },
    guard(({ task: ref }: { task: string }) => {
      const task = findTask(tasks, ref);
      const all = tasks.list();
      const byId = new Map(all.map((t) => [t.id, t]));
      const names = labelNames();
      const children = childrenOf(all, task.id).map((t) => line(t, names, all));
      const body = description(task.id, (doc) =>
        toMarkdown(doc, undefined, (id) => byId.get(id)),
      );
      const mentions = pages
        .taskMentions(task.id)
        .map((page) => `- ${pageLinkMarkdown(page.id, page.title)}`);
      const fields = fieldsText(task, names, all);
      return text(
        `# ${task.key} ${task.title || 'Untitled'}\n\n${
          task.kind === 'epic' ? 'Epic, status' : 'Status'
        }: ${STATUS_LABEL[task.status]}${
          fields ? `, ${fields}` : ''
        } (id: ${task.id})${body ? `\n\n${body}` : ''}${
          children.length > 0
            ? `\n\n${task.kind === 'epic' ? 'Tasks' : 'Subtasks'}:\n${children.join('\n')}`
            : ''
        }${mentions.length > 0 ? `\n\nMentioned in:\n${mentions.join('\n')}` : ''}`,
      );
    }),
  );

  server.registerTool(
    'create_task',
    {
      title: 'Create task',
      description:
        'Create a task at the end of a status (to do by default), optionally with a Markdown description, a priority, a due date and labels. Make it an epic to group other tasks, or put it inside an epic or task with `parent`; the chain goes at most epic, task, subtask. Returns its key.',
      inputSchema: {
        title: Title,
        status: TaskStatus.optional(),
        kind: TaskKind.optional().describe('task (the default) or epic'),
        parent: TaskRef.optional().describe(
          'The epic or task it goes inside (key or id)',
        ),
        description: z.string().max(MAX_MARKDOWN).optional(),
        priority: TaskPriority.optional(),
        due_date: DueDateArg,
        labels: LabelsArg,
      },
    },
    guard(
      ({
        title,
        status,
        kind,
        parent,
        description: markdown,
        priority,
        due_date: dueDate,
        labels,
      }: {
        title: string;
        status?: TaskStatus | undefined;
        kind?: TaskKind | undefined;
        parent?: string | undefined;
        description?: string | undefined;
        priority?: TaskPriority | undefined;
        due_date?: string | null | undefined;
        labels?: string[] | undefined;
      }) => {
        // Convert first, so bad Markdown leaves no task behind.
        const blocks = markdown ? fromMarkdown(markdown) : [];
        const parentId = parent ? findTask(tasks, parent).id : null;
        const task = tasks.hold(() => {
          // Labels first: one that cannot be made leaves no task behind.
          const ids = labelIds(labels);
          return setFields(
            tasks.create(title, status ?? 'todo', AGENT_ORIGIN, {
              kind,
              parentId,
            }),
            { priority, dueDate, labels: ids },
          );
        });
        if (blocks.length > 0) {
          const doc = new Y.Doc();
          try {
            Y.applyUpdate(doc, tasks.load(task.id));
            const before = Y.encodeStateVector(doc);
            doc.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, blocks);
            tasks.applyUpdate(
              task.id,
              Y.encodeStateAsUpdate(doc, before),
              AGENT_ORIGIN,
            );
          } finally {
            doc.destroy();
          }
        }
        const fields = fieldsText(task, labelNames(), tasks.list());
        return text(
          `Created ${task.kind === 'epic' ? 'epic ' : ''}${task.key} “${task.title}” in ${STATUS_LABEL[task.status]}${
            fields ? `, ${fields}` : ''
          } (id: ${task.id}).`,
        );
      },
    ),
  );

  server.registerTool(
    'update_task',
    {
      title: 'Update task',
      description:
        'Rename a task, move it to another status (todo, doing, done), for example to mark it done, or set its priority, due date, labels, kind (task or epic) or parent. A moved task goes to the end of its new status unless `index` says where (0 is the top). Moving a task with open subtasks to done leaves them open unless `subtasks` is done.',
      inputSchema: {
        task: TaskRef,
        title: Title.optional(),
        status: TaskStatus.optional(),
        index: z.number().int().nonnegative().optional(),
        subtasks: SubtasksOnDone.optional().describe(
          'When moving to done: done also finishes every open task inside it; open (the default) leaves them',
        ),
        kind: TaskKind.optional(),
        parent: TaskRef.nullable()
          .optional()
          .describe('The epic or task it goes inside, or null to take it out'),
        priority: TaskPriority.optional(),
        due_date: DueDateArg,
        labels: LabelsArg,
      },
    },
    guard(
      ({
        task: ref,
        title,
        status,
        index,
        subtasks,
        kind,
        parent,
        priority,
        due_date: dueDate,
        labels,
      }: {
        task: string;
        title?: string | undefined;
        status?: TaskStatus | undefined;
        index?: number | undefined;
        subtasks?: SubtasksOnDone | undefined;
        kind?: TaskKind | undefined;
        parent?: string | null | undefined;
        priority?: TaskPriority | undefined;
        due_date?: string | null | undefined;
        labels?: string[] | undefined;
      }) => {
        if (
          title === undefined &&
          status === undefined &&
          index === undefined &&
          priority === undefined &&
          dueDate === undefined &&
          labels === undefined &&
          kind === undefined &&
          parent === undefined &&
          subtasks === undefined
        )
          return failure(
            'Give a new title, status, index, priority, due date, labels, kind or parent.',
          );
        const task = findTask(tasks, ref);
        // An epic sits at the top, so making one takes it out of its parent.
        const parentId =
          parent === undefined
            ? kind === 'epic' && task.parentId
              ? null
              : undefined
            : parent === null
              ? null
              : findTask(tasks, parent).id;
        const done: string[] = [];
        const before = fieldsText(task, labelNames());
        const updated = setFields(task, {
          priority,
          dueDate,
          labels: labelIds(labels),
          kind,
          parentId,
        });
        const after = fieldsText(updated, labelNames());
        if (after !== before) {
          done.push(
            after ? `now has ${after}` : 'has no priority, due date or labels',
          );
        }
        if (updated.kind !== task.kind) {
          done.push(`is now ${updated.kind === 'epic' ? 'an epic' : 'a task'}`);
        }
        if (updated.parentId !== task.parentId) {
          const all = tasks.list();
          const key = (id: string | null) =>
            all.find((t) => t.id === id)?.key ?? 'its parent';
          done.push(
            updated.parentId
              ? `is now inside ${key(updated.parentId)}`
              : `was taken out of ${key(task.parentId)}`,
          );
        }
        if (title !== undefined && title !== task.title) {
          tasks.rename(task.id, title, AGENT_ORIGIN);
          done.push(`renamed to “${title}”`);
        }
        const target = status ?? task.status;
        // Open tasks inside one that is about to be finished.
        const openBefore =
          target === 'done' && (task.status !== 'done' || subtasks === 'done')
            ? openInside(task, tasks.list())
            : [];
        if (
          target !== task.status ||
          index !== undefined ||
          (subtasks === 'done' && openBefore.length > 0)
        ) {
          const end =
            target === task.status && index === undefined
              ? task.position
              : tasks.list().filter((t) => t.status === target).length;
          // Renaming and moving are separate changes, each told to the app.
          const moved = tasks.move(
            task.id,
            target,
            index ?? end,
            AGENT_ORIGIN,
            subtasks,
          );
          if (moved.length > 0) {
            const now = tasks.get(task.id);
            const finished = openBefore.map((t) => t.key).join(', ');
            if (target === task.status && index === undefined) {
              // Already done: only what was open inside it moved.
              done.push(`finished ${finished} inside it`);
            } else
              done.push(
                `moved to ${STATUS_LABEL[target]}${
                  index === undefined ? '' : `, position ${now.position + 1}`
                }${
                  subtasks === 'done' && openBefore.length > 0
                    ? ` with ${openBefore.map((t) => t.key).join(', ')}`
                    : ''
                }`,
              );
            if (subtasks !== 'done' && openBefore.length > 0) {
              done.push(
                `still has open tasks inside: ${openBefore
                  .map((t) => t.key)
                  .join(', ')} (pass subtasks: done to finish them too)`,
              );
            }
          }
        }
        if (done.length === 0) return text(`${task.key} is unchanged.`);
        return text(`${task.key} ${done.join(' and ')}.`);
      },
    ),
  );
}
