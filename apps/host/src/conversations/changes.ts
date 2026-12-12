import {
  pagePlace,
  PageCopyUndo,
  PageId,
  CommentId,
  MailMessageId,
  MailReplyHead,
  PAGE_CONTENT_FIELD,
  TaskCommentId,
  TaskId,
  type ConversationRef,
  type Task,
} from '@ariadne/contracts';
import { createHash } from 'node:crypto';
import * as Y from 'yjs';
import { z } from 'zod';
import type { ArtifactStore } from '../artifacts/store.ts';
import type { CommentStore } from '../comments.ts';
import type { MailAgent } from '../mail/agent.ts';
import type { ToolHook } from '../mcp-hook.ts';
import type { Databases } from '../databases/databases.ts';
import { copyUndo } from '../page-copy.ts';
import type { PageStore } from '../pages.ts';
import type { Settings } from '../settings/store.ts';
import type { ProjectStore } from '../projects.ts';
import type { TaskStore } from '../tasks/store.ts';
import { TaskDiff, taskDiffs, type TrackedFields } from '../tasks/task-undo.ts';
import {
  DATABASE_UNDO,
  DATABASE_WATCHERS,
  watchRows,
} from './database-changes.ts';
import { SettingUndo, watchSetting } from './setting-changes.ts';
import { PROJECT_UNDO, PROJECT_WATCHERS } from './project-changes.ts';
import { MAIL_WATCHERS } from './mail-changes.ts';
import {
  SHARED_FILE_UNDO,
  SHARED_FILE_WATCHERS,
} from './shared-file-changes.ts';
import { field } from './tools.ts';

/** What takes a change back, stored as JSON with the change, by its kind. */
export const Undo = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('page-created') }),
  z.object({ kind: z.literal('page-duplicated'), copy: PageCopyUndo }),
  z.object({
    kind: z.literal('page-moved'),
    parentId: PageId.nullable(),
    projectId: z.uuid().nullable(),
    index: z.number(),
    position: z.number(),
    movedParent: PageId.nullable(),
    movedProject: z.uuid().nullable(),
  }),
  /** The Yjs update that reverses the edit, in base64. */
  z.object({ kind: z.literal('page-edited'), update: z.string() }),
  /** The title before, and the one the chat gave. */
  z.object({
    kind: z.literal('page-renamed'),
    title: z.string(),
    renamed: z.string(),
  }),
  z.object({ kind: z.literal('task-created') }),
  /**
   * The tasks it changed, in the order to put them back, and the copies
   * that finishing repeating tasks made.
   */
  z.object({
    kind: z.literal('task-updated'),
    tasks: z.array(TaskDiff),
    copies: z.array(TaskId).optional(),
  }),
  z.object({ kind: z.literal('artifact-created') }),
  /**
   * Its title and HTML before, and what the update left them as (the HTML
   * as a hash), so undo leaves alone what changed again since.
   */
  z.object({
    kind: z.literal('artifact-updated'),
    title: z.string(),
    html: z.string(),
    renamed: z.string(),
    htmlHash: z.string(),
  }),
  z.object({ kind: z.literal('comment-added'), threadId: CommentId }),
  /** A comment on a task, which undo deletes. */
  z.object({
    kind: z.literal('task-comment-added'),
    commentId: TaskCommentId,
  }),
  /** The reply, and whether it reopened a resolved thread. */
  z.object({
    kind: z.literal('comment-replied'),
    threadId: CommentId,
    commentId: CommentId,
    reopened: z.boolean(),
  }),
  /** A conversation archived or deleted; undo moves it back to the inbox. */
  z.object({ kind: z.literal('mail-moved'), id: MailMessageId }),
  /** Only the messages whose read state the assistant changed. */
  z.object({ kind: z.literal('mail-unread'), ids: z.array(MailMessageId) }),
  z.object({ kind: z.literal('mail-read'), ids: z.array(MailMessageId) }),
  /** A conversation snoozed; undo puts back the snooze it had, or none. */
  z.object({
    kind: z.literal('mail-snoozed'),
    id: MailMessageId,
    before: z.string().nullable(),
  }),
  /** The reply draft before the chat wrote one, which undo puts back. */
  z.object({
    kind: z.literal('mail-reply-drafted'),
    id: MailMessageId,
    draft: z.string().nullable(),
    head: MailReplyHead.nullable(),
    /** What the chat wrote; undo leaves a draft changed since alone. */
    written: z.string(),
  }),
  /** A new mail drafted; undo throws it away unless the user changed it since. */
  z.object({
    kind: z.literal('mail-draft-created'),
    updatedAt: z.string(),
  }),
  SettingUndo,
  ...PROJECT_UNDO,
  ...DATABASE_UNDO,
  ...SHARED_FILE_UNDO,
]);
export type Undo = z.infer<typeof Undo>;

/** A change a reply made, before it is stored. */
export interface NewChange {
  ref: ConversationRef;
  summary: string;
  /** Its kind, and what takes it back. */
  undo: Undo;
}

interface Stores {
  settings?: Settings | undefined;
  projects?: ProjectStore | undefined;
  pages: PageStore;
  databases?: Databases | undefined;
  tasks: TaskStore;
  artifacts: ArtifactStore;
  comments: CommentStore;
  mail?: MailAgent | undefined;
}

/** A short hash of an artifact's HTML, to tell whether it changed. */
export const htmlHash = (html: string): string =>
  createHash('sha256').update(html).digest('base64url');

/** True for a tool whose handler did not finish before returning. */
const pending = (result: unknown): boolean => result instanceof Promise;

const pageRef = (stores: Stores, id: string): ConversationRef => ({
  kind: 'page',
  id,
  title: stores.pages.list().find((p) => p.id === id)?.title || 'Untitled',
});

const artifactRef = ({ id, title }: { id: string; title: string }) => ({
  kind: 'artifact' as const,
  id,
  title,
});

const taskRef = (task: Task): ConversationRef => ({
  kind: 'task',
  id: task.id,
  title: `${task.key} ${task.title}`,
});

/**
 * Records every change a tool call makes to pages, tasks, artifacts and
 * comments, with what takes it back. A call that changes nothing records
 * nothing; one that fails part way still records what it did change.
 */
export function recordChanges(
  stores: Stores,
  record: (change: NewChange) => void,
): ToolHook {
  return (name, args, run) => {
    const later = MAIL_WATCHERS[name] ?? SHARED_FILE_WATCHERS[name];
    if (later) return watchLater(later(stores, args), run, record);
    const watch = WATCHERS[name] ?? DATABASE_WATCHERS[name];
    if (!watch) return run();
    const finish = watch(stores, args);
    const result = run();
    // Writes must finish inside the call, or before and after say nothing.
    if (pending(result)) throw new Error(`${name} must not be async`);
    const found = finish();
    for (const change of [found ?? []].flat()) record(change);
    return result;
  };
}

/**
 * Mail's tools wait on the mail server and shared file tools on the disk,
 * so they record once the call answers, from what they looked at before,
 * whether it worked and what it answered.
 */
function watchLater<R>(
  finish: (worked: boolean, answer: unknown) => NewChange | undefined,
  run: () => R,
  record: (change: NewChange) => void,
): R {
  const result = run();
  if (!(result instanceof Promise)) throw new Error(`Tools answer later`);
  return result.then((answer: unknown) => {
    const change = finish(!isErrorAnswer(answer), answer);
    if (change) record(change);
    return answer;
  }) as R;
}

/** An MCP tool answer that says it failed. */
const isErrorAnswer = (answer: unknown): boolean =>
  typeof answer === 'object' &&
  answer !== null &&
  (answer as { isError?: unknown }).isError === true;

/** The write tools whose changes are recorded. */
export const recordedTools = (): string[] => [
  ...Object.keys(WATCHERS),
  ...Object.keys(DATABASE_WATCHERS),
  ...Object.keys(MAIL_WATCHERS),
  ...Object.keys(SHARED_FILE_WATCHERS),
];

/** Looks before a call; the function it returns looks after and says what changed. */
type Watcher = (
  stores: Stores,
  args: unknown,
) => () => NewChange | NewChange[] | undefined;

const WATCHERS: Record<string, Watcher | undefined> = {
  change_setting: watchSetting,
  ...PROJECT_WATCHERS,
  duplicate_page: ({ pages, tasks }) => {
    const before = new Set(pages.list().map((p) => p.id));
    const known = new Set(tasks.list().map((t) => t.id));
    return () => {
      const added = pages.list().filter((page) => !before.has(page.id));
      const root = added.find(
        (page) => !page.parentId || before.has(page.parentId),
      );
      if (!root) return undefined;
      const taskIds = tasks
        .list()
        .filter((t) => !known.has(t.id))
        .map((t) => t.id);
      return {
        ref: { kind: 'page', id: root.id, title: root.title },
        summary: 'Duplicated',
        undo: {
          kind: 'page-duplicated',
          copy: copyUndo(
            added.map((p) => p.id),
            tasks,
            taskIds,
          ),
        },
      };
    };
  },
  move_page: (stores, args) => {
    const id = field(args, 'id');
    const all = stores.pages.list();
    const before = all.find((p) => p.id === id);
    return () => {
      const after = stores.pages.list().find((p) => p.id === id);
      if (
        !before ||
        !after ||
        (before.parentId === after.parentId &&
          before.projectId === after.projectId &&
          before.position === after.position)
      )
        return undefined;
      return {
        ref: pageRef(stores, after.id),
        summary: 'Moved',
        undo: {
          kind: 'page-moved',
          ...pagePlace(all, before),
          position: after.position,
          movedParent: after.parentId,
          movedProject: after.projectId,
        },
      };
    };
  },
  create_page: ({ pages }) => {
    const before = new Set(pages.list().map((p) => p.id));
    return () => {
      const page = pages.list().find((p) => !before.has(p.id));
      return (
        page && {
          ref: { kind: 'page', id: page.id, title: page.title || 'Untitled' },
          summary: 'Created',
          undo: { kind: 'page-created' },
        }
      );
    };
  },
  append_to_page: (stores, args) => {
    // Front matter on a row sets its values beside the text it adds.
    const text = pageEdit(stores, args, 'Added to');
    const values = watchRows(stores, [field(args, 'id') ?? '']);
    return () => [text(), values()].filter((c) => c !== undefined);
  },
  replace_in_page: (stores, args) => pageEdit(stores, args, 'Edited'),
  rename_page: (stores, args) => {
    const id = field(args, 'id') ?? '';
    const title = () => stores.pages.list().find((p) => p.id === id)?.title;
    const before = title();
    return () => {
      const after = title();
      if (before === undefined || after === undefined || before === after)
        return undefined;
      return {
        ref: pageRef(stores, id),
        summary: `Renamed “${before || 'Untitled'}” to`,
        undo: { kind: 'page-renamed', title: before, renamed: after },
      };
    };
  },
  create_task: ({ tasks }) => {
    const before = new Set(tasks.list().map((t) => t.id));
    return () => {
      const task = tasks.list().find((t) => !before.has(t.id));
      return (
        task && {
          ref: taskRef(task),
          summary: 'Created',
          undo: { kind: 'task-created' },
        }
      );
    };
  },
  create_artifact: ({ artifacts }) => {
    const before = new Set(artifacts.list().map((a) => a.id));
    return () => {
      const made = artifacts.list().find((a) => !before.has(a.id));
      return (
        made && {
          ref: artifactRef(made),
          summary: 'Made',
          undo: { kind: 'artifact-created' },
        }
      );
    };
  },
  update_artifact: ({ artifacts }, args) => {
    const id = field(args, 'id') ?? '';
    const before = artifacts.find(id);
    return () => {
      const after = artifacts.find(id);
      if (!before || !after) return undefined;
      if (before.title === after.title && before.html === after.html)
        return undefined;
      return {
        ref: artifactRef(after),
        summary: 'Changed',
        undo: {
          kind: 'artifact-updated',
          title: before.title,
          html: before.html,
          renamed: after.title,
          htmlHash: htmlHash(after.html),
        },
      };
    };
  },
  add_comment: (stores, args) => {
    const pageId = field(args, 'page_id') ?? '';
    const before = threadIds(stores.comments, pageId);
    return () => {
      const added = threadIds(stores.comments, pageId).find(
        (id) => !before.includes(id),
      );
      if (added === undefined) return undefined;
      return {
        ref: pageRef(stores, pageId),
        summary: `Commented on “${excerpt(field(args, 'quote'))}” in`,
        undo: { kind: 'comment-added', threadId: added },
      };
    };
  },
  reply_to_comment: (stores, args) => {
    const threadId = field(args, 'thread_id') ?? '';
    const before = stores.comments.find(threadId);
    return () => {
      const after = stores.comments.find(threadId);
      const known = new Set(before?.comments.map((c) => c.id));
      const reply = after?.comments.find((c) => !known.has(c.id));
      if (!before || !after || !reply) return undefined;
      return {
        ref: pageRef(stores, after.pageId),
        summary: `Replied “${excerpt(reply.body)}” to a comment in`,
        undo: {
          kind: 'comment-replied',
          threadId,
          commentId: reply.id,
          reopened: before.resolvedAt !== null && after.resolvedAt === null,
        },
      };
    };
  },
  add_task_comment: ({ tasks }, args) => {
    const target = findTask(tasks, field(args, 'task'));
    // Others may write to the task meanwhile: look past their entries.
    const latest = () =>
      target ? tasks.activity.list(target.id, { limit: 20 }).entries : [];
    const before = latest()[0]?.id ?? 0;
    return () => {
      // Newest first: the first comment written after the call began.
      const entry = latest()
        .filter((e) => e.id > before && e.comment)
        .at(-1);
      if (!target || !entry?.comment) return undefined;
      return {
        ref: taskRef(tasks.get(target.id)),
        summary: `Commented “${excerpt(field(args, 'body'))}” on`,
        undo: { kind: 'task-comment-added', commentId: entry.comment.id },
      };
    };
  },
  plan_today: (stores, args) => todayChange(stores, args, 'Put in Today'),
  remove_from_today: (stores, args) =>
    todayChange(stores, args, 'Took out of Today'),
  update_task: ({ tasks }, args) => {
    const before = tasks.list();
    const target = findTask(tasks, field(args, 'task'));
    return () => {
      if (!target) return undefined;
      const after = tasks.list();
      const changed = taskDiffs(before, after, new Set([target.id]));
      if (changed.length === 0) return undefined;
      const had = new Set(before.map((t) => t.id));
      const copies = after.filter((t) => !had.has(t.id)).map((t) => t.id);
      const own = changed.find((t) => t.id === target.id);
      return {
        ref: taskRef(tasks.get(target.id)),
        summary: own
          ? `Changed ${fieldWords(own, copies.length > 0)} of`
          : changed.some((t) => 'status' in t.before)
            ? 'Finished tasks inside'
            : 'Changed the tasks blocked by',
        undo: {
          kind: 'task-updated',
          tasks: changed,
          ...(copies.length > 0 ? { copies } : {}),
        },
      };
    };
  },
};

/**
 * A change to Today, named after the first task it names (`and 2 more`
 * when it names several), which undo puts back where it was.
 */
function todayChange(
  { tasks }: Stores,
  args: unknown,
  summary: string,
): () => NewChange | undefined {
  const before = tasks.list();
  const refs = (args as { tasks?: unknown } | null)?.tasks;
  const named = (Array.isArray(refs) ? refs : [])
    .map((ref) => findTask(tasks, typeof ref === 'string' ? ref : undefined))
    .filter((task) => task !== undefined);
  return () => {
    const first = named[0];
    if (!first) return undefined;
    const changed = taskDiffs(
      before,
      tasks.list(),
      new Set(named.map((t) => t.id)),
    );
    if (changed.length === 0) return undefined;
    const more = named.length > 1 ? ` (and ${named.length - 1} more)` : '';
    return {
      ref: taskRef(tasks.get(first.id)),
      summary: `${summary}${more}`,
      undo: { kind: 'task-updated', tasks: changed },
    };
  };
}

/** A model-written value cut short, so rows of one reply tell apart. */
const excerpt = (value = ''): string => {
  const line = value.replace(/\s+/g, ' ').trim();
  return line.length > 40 ? `${line.slice(0, 39)}…` : line;
};

const threadIds = (comments: CommentStore, pageId: string): string[] =>
  comments.list(pageId).map((thread) => thread.id);

/** The task the model named, found the way the tools find it. */
function findTask(tasks: TaskStore, ref: string | undefined): Task | undefined {
  try {
    return ref === undefined ? undefined : tasks.find(ref);
  } catch {
    // No such task: the call fails and changes nothing.
    return undefined;
  }
}

function pageEdit(stores: Stores, args: unknown, summary: string) {
  const id = field(args, 'id') ?? '';
  const before = stateOf(stores.pages, id);
  return (): NewChange | undefined => {
    const after = stateOf(stores.pages, id);
    if (!before || !after) return undefined;
    const update = reverseUpdate(before, after);
    if (!update) return undefined;
    return {
      ref: pageRef(stores, id),
      summary,
      undo: {
        kind: 'page-edited',
        update: Buffer.from(update).toString('base64'),
      },
    };
  };
}

function stateOf(pages: PageStore, id: string): Uint8Array | undefined {
  try {
    return pages.load(id);
  } catch {
    // A missing page: the tool call fails and records nothing.
    return undefined;
  }
}

/**
 * The Yjs update that takes a page from `after` back to `before`, merging
 * with whatever is edited since: it deletes what the edit inserted and puts
 * back what it deleted, the way the editor's own undo does. Undefined when
 * nothing changed.
 */
export function reverseUpdate(
  before: Uint8Array,
  after: Uint8Array,
): Uint8Array | undefined {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, before);
    const edit = Symbol('edit');
    const undo = new Y.UndoManager(doc.getXmlFragment(PAGE_CONTENT_FIELD), {
      trackedOrigins: new Set([edit]),
    });
    Y.applyUpdate(doc, Y.diffUpdate(after, Y.encodeStateVector(doc)), edit);
    let reverse: Uint8Array | undefined;
    doc.on('update', (update: Uint8Array) => (reverse = update));
    undo.undo();
    undo.destroy();
    return reverse;
  } finally {
    doc.destroy();
  }
}

const FIELD_WORDS: [keyof TrackedFields, string][] = [
  ['title', 'title'],
  ['priority', 'priority'],
  ['dueDate', 'due date'],
  ['labels', 'labels'],
  ['kind', 'kind'],
  ['parentId', 'parent'],
  ['blockedBy', 'blockers'],
  ['repeat', 'repeat'],
];

/** The changed fields in words, such as `status and priority`. */
function fieldWords({ before }: TaskDiff, copied: boolean): string {
  // Finishing a repeating task hands its repeat to the copy: not a change
  // anyone asked for.
  const words = FIELD_WORDS.filter(
    ([key]) => key in before && !(copied && key === 'repeat'),
  ).map(([, word]) => word);
  // A move within its own status changes only the place.
  if ('status' in before) words.unshift('status');
  else if ('position' in before) words.unshift('place');
  if (words.length === 0) return 'project';
  return words.length === 1
    ? words[0]!
    : `${words.slice(0, -1).join(', ')} and ${words.at(-1)!}`;
}
