import type { PropertyValue, TaskRepeat } from '@ariadne/contracts';
import { isNull, sql } from 'drizzle-orm';
import {
  blob,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  sqliteView,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';

/** Small key/value facts about the workspace itself, such as when it was created. */
export const workspaceMeta = sqliteTable('workspace_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

/** Games and products that group pages and tasks. */
export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  icon: text('icon').notNull().default(''),
  /** The rail tile's colour (`LabelColor`); null for one from the name. */
  color: text('color'),
  pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
  position: integer('position').notNull(),
  /** The AI panel's and chat's starting provider and model; null for none. */
  aiProvider: text('ai_provider'),
  aiModel: text('ai_model'),
  /** Its identity (`identities`); null for the default one. */
  identityId: text('identity_id'),
  /** Whether its runs may go to the cloud (`Project.cloudRuns`). */
  cloudRuns: integer('cloud_runs', { mode: 'boolean' })
    .notNull()
    .default(false),
  /** Whether its Codex runs may go to Codex Cloud (`Project.codexCloudRuns`). */
  codexCloudRuns: integer('codex_cloud_runs', { mode: 'boolean' })
    .notNull()
    .default(false),
  /**
   * When it was archived (`Project.archivedAt`): out of the rail, project
   * lists and search, its pages and tasks kept. Null while in use.
   */
  archivedAt: text('archived_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

/** Folders on disk linked to a project. Ariadne only keeps the path. */
export const projectFolders = sqliteTable(
  'project_folders',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    position: integer('position').notNull(),
    /**
     * Whether search inside files reads this folder. A path linked to
     * several projects has the same choice in each.
     */
    searchInside: integer('search_inside', { mode: 'boolean' })
      .notNull()
      .default(true),
    /**
     * Folders and patterns search leaves out, in `.gitignore` syntax, the
     * same in every project that links the path.
     */
    leftOut: text('left_out', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default([]),
    /** Generated folders (relative, with `/`) searched after all. */
    searchedGenerated: text('searched_generated', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default([]),
  },
  (table) => [primaryKey({ columns: [table.projectId, table.path] })],
);

/** The page tree. Content lives in `pageDocs`. */
export const pages = sqliteTable(
  'pages',
  {
    id: text('id').primaryKey(),
    parentId: text('parent_id').references((): AnySQLiteColumn => pages.id, {
      onDelete: 'cascade',
    }),
    title: text('title').notNull().default(''),
    /** A short mark before the title, usually one emoji; empty for none. */
    icon: text('icon').notNull().default(''),
    position: integer('position').notNull(),
    /** Offered by New page as a starting point for new pages. */
    isTemplate: integer('is_template', { mode: 'boolean' })
      .notNull()
      .default(false),
    /**
     * The project it belongs to. Children share their parent's, and
     * top-level pages are ordered among those of the same project.
     */
    projectId: text('project_id').references(() => projects.id, {
      onDelete: 'set null',
    }),
    createdAt: text('created_at')
      .notNull()
      .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
    updatedAt: text('updated_at')
      .notNull()
      .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
    /**
     * When the page went to the trash, or null. Every page inside a trashed
     * page carries the same time; lists, search and links leave them out.
     */
    trashedAt: text('trashed_at'),
    /**
     * For the page that was trashed itself (not the pages inside it): the
     * parent it had, to restore it there. Its `parentId` is null while in the
     * trash, so the parent going away never takes it along. No foreign key:
     * the parent may be gone by the time it is restored.
     */
    trashedParentId: text('trashed_parent_id'),
  },
  (table) => [
    index('pages_parent_position').on(table.parentId, table.position),
    index('pages_project').on(table.projectId),
    index('pages_trashed').on(table.trashedAt),
  ],
);

/**
 * Pages in the tree, without those in the trash, for raw SQL queries. A
 * migration that rebuilds `pages` must drop this view first and make it
 * again after (drizzle-kit does when the definition changes).
 */
export const livePages = sqliteView('live_pages').as((qb) =>
  qb.select().from(pages).where(isNull(pages.trashedAt)),
);

/** Each page's content as one merged Yjs state. */
export const pageDocs = sqliteTable('page_docs', {
  pageId: text('page_id')
    .primaryKey()
    .references(() => pages.id, { onDelete: 'cascade' }),
  state: blob('state', { mode: 'buffer' }).notNull(),
});

/** Files pages refer to, such as pasted images. Same bytes, same row. */
export const files = sqliteTable('files', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  size: integer('size').notNull(),
  sha256: text('sha256').notNull().unique(),
  data: blob('data', { mode: 'buffer' }).notNull(),
  createdAt: text('created_at')
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
});

/** Link previews fetched for link cards, kept so a page isn't fetched twice. */
export const linkPreviews = sqliteTable('link_previews', {
  url: text('url').primaryKey(),
  /** The preview as JSON, in the shape of the LinkPreview contract. */
  preview: text('preview').notNull(),
  fetchedAt: text('fetched_at').notNull(),
});

/** Time boxes tasks are pulled into, open without `closedAt`; days `YYYY-MM-DD`. */
export const sprints = sqliteTable('sprints', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  startDate: text('start_date').notNull(),
  endDate: text('end_date').notNull(),
  closedAt: text('closed_at'),
  createdAt: text('created_at').notNull(),
});

/** Tasks. Each status is its own ordered list. Descriptions live in `taskDocs`. */
export const tasks = sqliteTable(
  'tasks',
  {
    id: text('id').primaryKey(),
    /** Shown as `T-<number>`. Taken from a counter, so never reused. */
    number: integer('number').notNull().unique(),
    title: text('title').notNull().default(''),
    status: text('status', { enum: ['todo', 'doing', 'done'] }).notNull(),
    position: integer('position').notNull(),
    priority: text('priority', {
      enum: ['none', 'low', 'medium', 'high', 'urgent'],
    })
      .notNull()
      .default('none'),
    /** A calendar day, `YYYY-MM-DD`, or null. */
    dueDate: text('due_date'),
    kind: text('kind', { enum: ['task', 'epic'] })
      .notNull()
      .default('task'),
    /** The epic or task it belongs to. Deleting that one leaves it at the top. */
    parentId: text('parent_id').references((): AnySQLiteColumn => tasks.id, {
      onDelete: 'set null',
    }),
    /** When it last moved to Done; null while it is not done. */
    doneAt: text('done_at'),
    /** The project it belongs to. Subtasks share their parent's. */
    projectId: text('project_id').references(() => projects.id, {
      onDelete: 'set null',
    }),
    /** The sprint it is in; deleting the sprint puts it back in the backlog. */
    sprintId: text('sprint_id').references(() => sprints.id, {
      onDelete: 'set null',
    }),
    /**
     * How it repeats once done (a `TaskRepeat`, checked when it is set), or
     * null. The copy made when it is done takes it over.
     */
    repeat: text('repeat', { mode: 'json' }).$type<TaskRepeat>(),
    /** When to remind the user, as an ISO time in UTC; null once it fired. */
    remindAt: text('remind_at'),
    /** The day it was chosen for Today, `YYYY-MM-DD`, or null. */
    todayOn: text('today_on'),
    /** Its place among the tasks chosen for Today; null when not chosen. */
    todayPosition: integer('today_position'),
    /** The agent run whose plan made it; deleting the run keeps it. */
    fromRun: text('from_run').references((): AnySQLiteColumn => agentRuns.id, {
      onDelete: 'set null',
    }),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('tasks_status_position').on(table.status, table.position),
    index('tasks_parent').on(table.parentId),
    index('tasks_project').on(table.projectId),
    index('tasks_sprint').on(table.sprintId),
    index('tasks_remind_at').on(table.remindAt),
  ],
);

/** Each task's description as one merged Yjs state. */
export const taskDocs = sqliteTable('task_docs', {
  taskId: text('task_id')
    .primaryKey()
    .references(() => tasks.id, { onDelete: 'cascade' }),
  state: blob('state', { mode: 'buffer' }).notNull(),
});

/** Labels for tasks. Names are unique ignoring case. */
export const taskLabels = sqliteTable(
  'task_labels',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    color: text('color', {
      enum: [
        'gray',
        'red',
        'orange',
        'yellow',
        'green',
        'teal',
        'blue',
        'purple',
        'pink',
      ],
    }).notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [uniqueIndex('task_labels_name').on(sql`lower(${table.name})`)],
);

/** Which labels each task carries. Both sides go when either is deleted. */
export const taskLabelLinks = sqliteTable(
  'task_label_links',
  {
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    labelId: text('label_id')
      .notNull()
      .references(() => taskLabels.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.labelId] }),
    index('task_label_links_label').on(table.labelId),
  ],
);

/**
 * Which tasks block which. A task is blocked while one of its blockers is
 * not done. Both sides go when either task is deleted.
 */
export const taskBlocks = sqliteTable(
  'task_blocks',
  {
    blockedId: text('blocked_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    blockerId: text('blocker_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.blockedId, table.blockerId] }),
    index('task_blocks_blocker').on(table.blockerId),
  ],
);

/**
 * Time spent on tasks. An entry without an end is the running timer; the
 * unique index lets only one run at a time.
 */
export const timeEntries = sqliteTable(
  'time_entries',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    startedAt: text('started_at').notNull(),
    endedAt: text('ended_at'),
  },
  (table) => [
    index('time_entries_task').on(table.taskId, table.startedAt),
    uniqueIndex('time_entries_running')
      .on(sql`(1)`)
      .where(isNull(table.endedAt)),
  ],
);

/**
 * Which pages each page links to, read from its page-link chips. Kept by the
 * host whenever a page is saved, so backlinks are one query. The target may
 * be a deleted page: queries join `pages` to leave those out. `passages`
 * holds the sentences the links sit in, as JSON `Passage`s (#825).
 */
export const pageLinks = sqliteTable(
  'page_links',
  {
    sourceId: text('source_id')
      .notNull()
      .references(() => pages.id, { onDelete: 'cascade' }),
    targetId: text('target_id').notNull(),
    passages: text('passages').notNull().default('[]'),
  },
  (table) => [
    primaryKey({ columns: [table.sourceId, table.targetId] }),
    index('page_links_target').on(table.targetId),
  ],
);

/**
 * Pages, tasks and conversations starred for the sidebar, in the order they
 * were starred. `itemId` points at `pages`, `tasks` or `conversations`
 * depending on `kind`, so it has no foreign key. Reads leave out deleted items; the next change clears them.
 */
export const favourites = sqliteTable(
  'favourites',
  {
    kind: text('kind', { enum: ['page', 'task', 'conversation'] }).notNull(),
    itemId: text('item_id').notNull(),
    position: integer('position').notNull(),
  },
  (table) => [primaryKey({ columns: [table.kind, table.itemId] })],
);

/** Pages, tasks and conversations the user opened, newest last; trimmed to the latest few. */
export const recentItems = sqliteTable(
  'recent_items',
  {
    kind: text('kind', { enum: ['page', 'task', 'conversation'] }).notNull(),
    itemId: text('item_id').notNull(),
    /** Grows with every open, so order never depends on the clock. */
    sequence: integer('sequence').notNull(),
  },
  (table) => [primaryKey({ columns: [table.kind, table.itemId] })],
);

/**
 * Which tasks each page mentions, read from its task chips. Kept by the host
 * whenever a page is saved, so a task's pages are one query. The task may be
 * deleted: queries start from the task's id, so those rows are never read.
 */
export const taskMentions = sqliteTable(
  'task_mentions',
  {
    pageId: text('page_id')
      .notNull()
      .references(() => pages.id, { onDelete: 'cascade' }),
    taskId: text('task_id').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.pageId, table.taskId] }),
    index('task_mentions_task').on(table.taskId),
  ],
);

type RowValues = Record<string, PropertyValue>;

/**
 * Saved versions of each page's content, for its history. Each holds the
 * whole Yjs state, and the Yjs snapshot (state vector and deletions) that
 * tells cheaply whether the page changed since.
 */
export const pageVersions = sqliteTable(
  'page_versions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    pageId: text('page_id')
      .notNull()
      .references(() => pages.id, { onDelete: 'cascade' }),
    createdAt: text('created_at').notNull(),
    author: text('author', { enum: ['user', 'ai', 'agent'] }).notNull(),
    /** For a restore, the time of the version it brought back. */
    restoredFrom: text('restored_from'),
    state: blob('state', { mode: 'buffer' }).notNull(),
    snapshot: blob('snapshot', { mode: 'buffer' }).notNull(),
    /** A database row's values then, by property id (#935); null for no row. */
    properties: text('properties', { mode: 'json' }).$type<RowValues>(),
  },
  (table) => [
    index('page_versions_page').on(table.pageId, table.id),
    // A project's Activity reads the newest versions first.
    index('page_versions_created').on(table.createdAt),
  ],
);

/** Which page is the daily note for each day. Deleting the page frees the day. */
export const dailyNotes = sqliteTable('daily_notes', {
  /** A calendar day in the user's time zone, `YYYY-MM-DD`. */
  date: text('date').primaryKey(),
  pageId: text('page_id')
    .notNull()
    .unique()
    .references(() => pages.id, { onDelete: 'cascade' }),
});

/**
 * Comments on passages of pages. A thread is its first comment (`threadId`
 * equals `id`) and its replies. The passage carries a `comment` mark with the
 * thread id in the page's Yjs document, so it follows edits; `quote` keeps
 * the text it had when the thread started, for when it is deleted.
 */
export const comments = sqliteTable(
  'comments',
  {
    id: text('id').primaryKey(),
    pageId: text('page_id')
      .notNull()
      .references(() => pages.id, { onDelete: 'cascade' }),
    threadId: text('thread_id').notNull(),
    /** Who wrote it: `user`, `ai` (the AI panel) or `agent` (over MCP). */
    author: text('author', { enum: ['user', 'ai', 'agent'] }).notNull(),
    body: text('body').notNull(),
    /** On a thread's first comment only. */
    quote: text('quote'),
    /** On a thread's first comment only: when it was resolved, if it is. */
    resolvedAt: text('resolved_at'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('comments_page').on(table.pageId),
    index('comments_thread').on(table.threadId),
  ],
);

/**
 * Agent runs (Claude Code, Codex or an ACP agent) started from Ariadne. A
 * run works in one of its project's folders; deleting the project or task
 * keeps the run, unlinked. `status`
 * is one of `RunStatus`; runs still `running` or `waiting` when the host
 * starts were cut off and become `interrupted`.
 */
export const agentRuns = sqliteTable(
  'agent_runs',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').references(() => projects.id, {
      onDelete: 'set null',
    }),
    taskId: text('task_id').references(() => tasks.id, {
      onDelete: 'set null',
    }),
    folder: text('folder').notNull(),
    title: text('title').notNull(),
    /** The agent it uses: one of `RunHarness`. */
    harness: text('harness', {
      enum: ['claude', 'codex', 'gemini', 'antigravity', 'copilot'],
    })
      .notNull()
      .default('claude'),
    /** An added connection it runs on (`ai_connections`); null: the harness's. */
    connection: text('connection'),
    /** The identity it works as, and its name then; null until it starts. */
    identityId: text('identity_id'),
    identityName: text('identity_name'),
    /**
     * Its identity's Git and GitHub (`GitAs`, as JSON) when it started, so
     * a change to the identity applies to the next run; null before then.
     */
    gitAs: text('git_as'),
    model: text('model'),
    permissionMode: text('permission_mode', {
      enum: ['ask', 'acceptEdits', 'plan'],
    }).notNull(),
    status: text('status', {
      enum: [
        'queued',
        'running',
        'waiting',
        'done',
        'failed',
        'stopped',
        'interrupted',
        'cloud',
      ],
    }).notNull(),
    /** Where its agent works: one of `RunWhere`. */
    where: text('where', { enum: ['computer', 'cloud'] })
      .notNull()
      .default('computer'),
    /** Where a cloud run is seen: its claude.ai session, or Codex Cloud. */
    cloudUrl: text('cloud_url'),
    /**
     * The commit a cloud run's branch on GitHub was at when its work last
     * came back for review, so the next check brings back only newer work.
     */
    cloudHead: text('cloud_head'),
    /** The agent's session (Codex's thread) id, which replies resume. */
    sessionId: text('session_id'),
    error: text('error'),
    costUsd: real('cost_usd'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    endedAt: text('ended_at'),
    /** A queued run's own branch; set for every run that went in the queue. */
    branch: text('branch'),
    /** The worktree it works in, while there is one. */
    worktree: text('worktree'),
    /** Its folder inside the worktree: where the agent starts. */
    workdir: text('workdir'),
    /** The commit the branch started from, which review diffs against. */
    baseCommit: text('base_commit'),
    /** The branch the user was on when it started: its pull request's base. */
    baseBranch: text('base_branch'),
    review: text('review', { enum: ['pending', 'accepted', 'discarded'] }),
    pullRequestUrl: text('pull_request_url'),
    /** The other run of a pair started together, to compare and keep one. */
    pairedWith: text('paired_with'),
    /** What to send the agent when the run's turn in the queue comes. */
    queuedPrompt: text('queued_prompt'),
    /** When it last joined the queue; the queue goes oldest first. */
    queuedAt: text('queued_at'),
  },
  (table) => [
    index('agent_runs_project').on(table.projectId),
    index('agent_runs_task').on(table.taskId),
    index('agent_runs_created').on(table.createdAt),
    // Usage read from the tools' logs asks whether Ariadne ran a session.
    index('agent_runs_session').on(table.sessionId),
  ],
);

/** Everything that happened in a run, in order. `data` is the event as JSON. */
export const agentRunEvents = sqliteTable(
  'agent_run_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id, { onDelete: 'cascade' }),
    at: text('at').notNull(),
    kind: text('kind').notNull(),
    data: text('data').notNull(),
  },
  (table) => [index('agent_run_events_run').on(table.runId, table.id)],
);

/** Files a run wrote or edited, as its tool calls show. */
export const agentRunFiles = sqliteTable(
  'agent_run_files',
  {
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    change: text('change', { enum: ['written', 'edited'] }).notNull(),
    at: text('at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.runId, table.path] })],
);

// The chat's conversations and the artifacts it makes.
export * from './chat-schema.ts';

// The search-by-meaning index.
export * from './semantic-schema.ts';
