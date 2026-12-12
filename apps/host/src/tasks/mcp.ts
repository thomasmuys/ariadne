import {
  childrenOf,
  daySpan,
  DUE_FILTERS,
  localDay,
  PAGE_CONTENT_FIELD,
  PRIORITY_FILTERS,
  TaskKind,
  TaskPriority,
  TaskStatus,
  TRASH_DAYS,
  type Project,
} from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { pageLinkMarkdown } from '../markdown/chips.ts';
import type { FileLookup } from '../files/markdown.ts';
import { fromMarkdown, MarkdownError } from '../markdown/parse.ts';
import { toMarkdown } from '../markdown/write.ts';
import { ProjectRef, projectName } from '../mcp-projects.ts';
import { DaySpanInput } from '../search-scope.ts';
import type { PageStore } from '../pages.ts';
import { ProjectError } from '../projects.ts';
import { labelNames } from './label-names.ts';
import {
  registerUpcomingTools,
  type UpcomingCalendars,
} from './mcp/upcoming.ts';
import { TaskError, type TaskFilter, type TaskStore } from './store.ts';
import {
  failure,
  fieldsText,
  taskNames,
  line,
  lines,
  STATUS_LABEL,
  text,
  type ToolResult,
} from './mcp/text.ts';
import {
  DueDateArg,
  LabelsArg,
  RepeatArg,
  TaskRef,
  Title,
} from './mcp/args.ts';
import { updateTask, UpdateInput, type TaskUpdate } from './mcp/update.ts';
import { registerLabels, registerFields } from './mcp/planning.ts';
import { registerSprints } from './mcp/sprints.ts';
import { registerTime } from './mcp/time.ts';
import { registerViews } from './mcp/views.ts';
import { listFields } from './mcp/fields.ts';
import {
  ActivityInput,
  readActivity,
  type ActivityArgs,
} from './mcp/activity.ts';
import { registerCommentTools } from './mcp/comments.ts';
import { registerTodayTools } from './mcp/today.ts';

/** Largest description one call may write. */
const MAX_MARKDOWN = 200_000;

const ListInput = {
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
  label: z.string().max(40).optional().describe('Only tasks with this label'),
  inside: TaskRef.optional().describe(
    'Only tasks inside this epic or task (key or id), at any depth',
  ),
  project: ProjectRef.optional(),
  from_run: z
    .uuid()
    .optional()
    .describe('Only tasks made from this agent run’s plan (its id)'),
};

const CreateInput = {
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
  repeat: RepeatArg.optional(),
  project: ProjectRef.optional(),
  from_run: z
    .uuid()
    .optional()
    .describe(
      'The agent run (its id, as find_runs gives it) whose plan this task comes from; the task links back to it',
    ),
};

const SearchInput = {
  query: z.string().trim().min(1).max(200),
  limit: z.number().int().min(1).max(50).optional(),
  project: ProjectRef.optional(),
  ...DaySpanInput,
};

type ListArgs = z.infer<z.ZodObject<typeof ListInput>>;
type SearchArgs = z.infer<z.ZodObject<typeof SearchInput>>;
type CreateArgs = z.infer<z.ZodObject<typeof CreateInput>>;

/** What the task tools work with. */
export interface TaskTools {
  tasks: TaskStore;
  pages: Pick<PageStore, 'taskMentions'>;
  /** The project an agent named; undefined means the whole workspace. */
  scope: (ref: string | undefined) => Project | undefined;
  /** Stored files, so a description can place one by its link. */
  files?: FileLookup | undefined;
  /** Who the caller is: every write is theirs, in task activity too. */
  origin: unknown;
  /** The user's calendars, whose events Upcoming lists beside the tasks. */
  calendars?: UpcomingCalendars | undefined;
  /** Every project, so Upcoming leaves archived ones out. */
  projects?: (() => readonly Project[]) | undefined;
}

/** Turns errors an agent can fix into tool failures it can read. */
const guard =
  <A>(run: (args: A) => ToolResult) =>
  (args: A) => {
    try {
      return run(args);
    } catch (error) {
      if (
        error instanceof TaskError ||
        error instanceof MarkdownError ||
        error instanceof ProjectError
      ) {
        return failure(error.message);
      }
      throw error;
    }
  };

/**
 * Task tools for agents and the assistant. Every write goes through
 * TaskStore with the caller's origin, so open apps update at once, know an
 * agent made the change, and the task's activity names who.
 */
export function registerTaskTools(server: McpServer, tools: TaskTools): void {
  const { tasks } = tools;

  server.registerTool(
    'list_tasks',
    {
      title: 'List tasks',
      description:
        'List tasks with their key, status, priority, due date, labels, custom fields, parent, subtask progress, blocking links and id, in board order. Epics are marked. By default only open tasks (to do and doing). Filter by project, priority, due date, label, or by the epic or task they sit in.',
      inputSchema: ListInput,
      annotations: { readOnlyHint: true },
    },
    guard((args: ListArgs) => listTasks(tools, args)),
  );

  server.registerTool(
    'search_tasks',
    {
      title: 'Search tasks',
      description:
        'Find tasks by key (T-12) or by words in their title, description or comments: every word must match a word or the start of one. Open tasks come first, then those whose title matches; when those are few, tasks with the words inside longer words or with one typo follow. Give a project to search only its tasks, and after or before to keep to tasks last changed in those days.',
      inputSchema: SearchInput,
      annotations: { readOnlyHint: true },
    },
    guard((args: SearchArgs) => searchTasks(tools, args)),
  );

  server.registerTool(
    'read_task',
    {
      title: 'Read task',
      description:
        'Read a task: its key, title, status, priority, due date, labels, custom fields, parent and blocking links (the tasks blocking it, with their status, and the tasks it blocks), its description as Markdown, the tasks inside it, and the pages that mention it.',
      inputSchema: { task: TaskRef },
      annotations: { readOnlyHint: true },
    },
    guard(({ task }: { task: string }) => readTask(tools, task)),
  );

  server.registerTool(
    'create_task',
    {
      title: 'Create task',
      description:
        "Create a task at the end of a status (to do by default), optionally with a Markdown description, a priority, a due date, labels and a repeat. Make it an epic to group other tasks, or put it inside an epic or task with `parent`; the chain goes at most epic, task, subtask. Give a project to put it in that project; a task inside another joins the parent's project. Give from_run when it is a step of an agent run's plan, so it links back to the run. Returns its key.",
      inputSchema: CreateInput,
    },
    guard((args: CreateArgs) => createTask(tools, args)),
  );

  server.registerTool(
    'update_task',
    {
      title: 'Update task',
      description:
        'Rename a task, move it to another status (todo, doing, done), for example to mark it done, or set its priority, due date, labels, custom fields, repeat, kind (task or epic), parent, or blocking links: `blocked_by` lists the tasks that must be done before it, `blocks` the tasks waiting on it. A task cannot block itself or a task that blocks it. A moved task goes to the end of its new status unless `index` says where (0 is the top). Moving a task with open subtasks to done leaves them open unless `subtasks` is done.',
      inputSchema: UpdateInput,
    },
    guard((args: TaskUpdate) => updateTask(tasks, args, tools.origin)),
  );

  server.registerTool(
    'read_task_activity',
    {
      title: 'Read task activity',
      description:
        'Read what happened to a task, newest first: who (the user, the assistant or an agent, with its run) changed its title, status, priority, due date, project, sprint, labels, parent, blocking links, repeat or custom fields, and when; when it was created, trashed or restored; and the comments on it, in Markdown, with their ids.',
      inputSchema: ActivityInput,
      annotations: { readOnlyHint: true },
    },
    guard((args: ActivityArgs) => readActivity(tasks, args)),
  );

  server.registerTool(
    'list_task_fields',
    {
      title: 'List task fields',
      description:
        "List the properties a project's tasks have, such as Engine with its options, with each one's type. Without a project, lists every project's. Set them with update_task's `fields`; rollups, formulas, IDs, times and authors are worked out by Ariadne and show in read_task. Use include_ids for field and choice ids. Add one with create_task_field or use add_property, giving the project's id as database_id.",
      inputSchema: {
        project: ProjectRef.optional(),
        include_ids: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    guard(
      ({
        project,
        include_ids,
      }: {
        project?: string | undefined;
        include_ids?: boolean | undefined;
      }) => listFields(tasks, tools.scope(project), tools.scope, include_ids),
    ),
  );

  const planning = { ...tools, guard };
  registerLabels(server, planning);
  registerFields(server, planning);
  registerSprints(server, planning);
  registerTime(server, planning);
  registerViews(server, planning);
  registerCommentTools(server, { ...tools, guard });
  registerTodayTools(server, { tasks, origin: tools.origin, guard });
  registerUpcomingTools(server, {
    tasks,
    calendars: tools.calendars,
    projects: tools.projects,
    scope: tools.scope,
    guard,
  });

  // Emptying the trash stays with the user: it cannot be undone.
  server.registerTool(
    'delete_task',
    {
      title: 'Delete task',
      description: `Move a task and every task inside it to the trash. The user can restore them from the trash in the app for ${TRASH_DAYS} days, with their description, labels and links; after that they are deleted for good.`,
      inputSchema: { task: TaskRef },
      annotations: { destructiveHint: true, idempotentHint: false },
    },
    guard(({ task }: { task: string }) =>
      deleteTask(tasks, task, tools.origin),
    ),
  );
}

function deleteTask(
  tasks: TaskStore,
  ref: string,
  origin: unknown,
): ToolResult {
  const task = tasks.find(ref);
  const inside = tasks.trash.put([task.id], origin).deleted.length - 1;
  const also =
    inside === 0
      ? ''
      : ` and ${inside === 1 ? 'one task' : `${inside} tasks`} inside it`;
  return text(`Moved ${task.key} “${task.title}”${also} to the trash.`);
}

function listTasks({ tasks, scope }: TaskTools, args: ListArgs): ToolResult {
  const project = scope(args.project);
  const filter = listFilter(tasks, args, project);
  if (typeof filter === 'string') return text(filter);
  const shown = tasks.list(filter);
  const where = project ? ` in ${projectName(project)}` : '';
  if (shown.length === 0) {
    const { priority, due, labelId, insideId, fromRun } = filter;
    if (priority !== 'any' || due !== 'any' || labelId || insideId || fromRun)
      return text(`No tasks${where} match those filters.`);
    return text(
      filter.status === 'all'
        ? `There are no tasks${where} yet.`
        : `No ${filter.status} tasks${where}.`,
    );
  }
  // Due dates mean little to an agent that does not know the day.
  const dated = filter.due !== 'any' || shown.some((task) => task.dueDate);
  const heading = [
    dated ? `Today is ${filter.today}.` : '',
    project ? `Tasks in ${projectName(project)}:` : '',
  ]
    .filter(Boolean)
    .join(' ');
  const list = lines(tasks, shown);
  return text(heading ? `${heading}\n${list}` : list);
}

/** The store filter for `list_tasks`, or why there can be no tasks. */
function listFilter(
  tasks: TaskStore,
  {
    status = 'open',
    priority = 'any',
    due = 'any',
    label,
    inside,
    from_run: fromRun,
  }: ListArgs,
  project: Project | undefined,
): Required<TaskFilter> | string {
  const insideId = inside === undefined ? undefined : tasks.find(inside).id;
  const labelId = label === undefined ? undefined : tasks.findLabel(label)?.id;
  if (label !== undefined && !labelId)
    return `There is no label called “${label}”.`;
  return {
    status,
    priority,
    due,
    labelId,
    insideId,
    projectId: project?.id,
    fromRun,
    today: localDay(),
  };
}

function searchTasks(
  { tasks, scope }: TaskTools,
  { query, limit = 10, project: ref, after, before }: SearchArgs,
): ToolResult {
  const project = scope(ref);
  const hits = tasks.search(query, {
    limit,
    projectId: project?.id,
    ...daySpan({ after, before }),
  });
  if (hits.length === 0) {
    const where = project ? ` in ${projectName(project)}` : '';
    return text(`No tasks${where} match “${query}”.`);
  }
  // Only the tasks found and their neighbours, not the whole list.
  const near = tasks.around(hits.map((hit) => hit.id));
  const byId = new Map(near.map((task) => [task.id, task]));
  const found = hits.flatMap((hit) => byId.get(hit.id) ?? []);
  return text(lines(tasks, found, near));
}

/** A task as `read_task` gives it, for anything else that shows it to a model. */
export function readTask(
  { tasks, pages }: Pick<TaskTools, 'tasks' | 'pages'>,
  ref: string,
): ToolResult {
  const task = tasks.find(ref);
  const all = tasks.list();
  const byId = new Map(all.map((t) => [t.id, t]));
  const inside = childrenOf(all, task.id);
  const names = taskNames(tasks, [task, ...inside]);
  const children = inside.map((t) => line(t, names, all));
  const body = tasks.readDescription(task.id, (doc) =>
    toMarkdown(doc, {
      taskOf: (id) => byId.get(id),
      labels: labelNames(tasks),
    }),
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
    } (id: ${task.id})${
      task.fromRun ? `\n\nMade from the plan of agent run ${task.fromRun}.` : ''
    }${body ? `\n\n${body}` : ''}${
      children.length > 0
        ? `\n\n${task.kind === 'epic' ? 'Tasks' : 'Subtasks'}:\n${children.join('\n')}`
        : ''
    }${mentions.length > 0 ? `\n\nMentioned in:\n${mentions.join('\n')}` : ''}`,
  );
}

function createTask(
  { tasks, scope, files, origin }: TaskTools,
  {
    title,
    description,
    parent,
    project: ref,
    due_date,
    from_run,
    ...fields
  }: CreateArgs,
): ToolResult {
  // Convert first, so bad Markdown leaves no task behind.
  const blocks = description
    ? fromMarkdown(description, { labels: labelNames(tasks), files })
    : [];
  const project = scope(ref);
  const parentTask = parent ? tasks.find(parent) : undefined;
  if (project && parentTask && parentTask.projectId !== project.id) {
    return failure(
      `${parentTask.key} is not in ${projectName(project)}. Leave out the project, or pick a parent inside it.`,
    );
  }
  const task = tasks.add(
    title,
    {
      ...fields,
      dueDate: due_date,
      parentId: parentTask?.id ?? null,
      projectId: project?.id ?? null,
      fromRun: from_run ?? null,
    },
    origin,
  );
  if (blocks.length > 0) {
    tasks.writeDescription(
      task.id,
      (doc) => doc.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, blocks),
      origin,
    );
  }
  const details = fieldsText(task, taskNames(tasks, [task]), tasks.list());
  return text(
    `Created ${task.kind === 'epic' ? 'epic ' : ''}${task.key} “${task.title}”${
      project ? ` in ${projectName(project)},` : ''
    } in ${STATUS_LABEL[task.status]}${
      details ? `, ${details}` : ''
    } (id: ${task.id}).`,
  );
}
