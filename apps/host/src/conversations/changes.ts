import {
  CommentId,
  PAGE_CONTENT_FIELD,
  TaskId,
  TaskKind,
  TaskPriority,
  TaskRepeat,
  TaskStatus,
  type ConversationRef,
  type Task,
} from '@ariadne/contracts';
import { createHash } from 'node:crypto';
import * as Y from 'yjs';
import { z } from 'zod';
import type { ArtifactStore } from '../artifacts/store.ts';
import type { CommentStore } from '../comments.ts';
import type { ToolHook } from '../mcp-hook.ts';
import type { PageStore } from '../pages.ts';
import type { TaskStore } from '../tasks/store.ts';
import { field } from './tools.ts';

/** The task fields an update can change, as they are stored on a task. */
const TaskFields = z.object({
  title: z.string(),
  status: TaskStatus,
  position: z.number().int().nonnegative(),
  priority: TaskPriority,
  dueDate: z.string().nullable(),
  labels: z.array(z.string()),
  kind: TaskKind,
  parentId: TaskId.nullable(),
  projectId: z.string().nullable(),
  blockedBy: z.array(TaskId),
  repeat: TaskRepeat.nullable(),
});
type TaskFields = z.infer<typeof TaskFields>;
const TRACKED = TaskFields.keyof().options;

/**
 * One task an update changed: the fields it changed, as they were before
 * and as the update left them, so undo can leave alone what changed since.
 */
export const TaskChange = z.object({
  id: TaskId,
  before: TaskFields.partial(),
  after: TaskFields.partial(),
});
export type TaskChange = z.infer<typeof TaskChange>;

/** What takes a change back, stored as JSON with the change, by its kind. */
export const Undo = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('page-created') }),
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
    tasks: z.array(TaskChange),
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
  /** The reply, and whether it reopened a resolved thread. */
  z.object({
    kind: z.literal('comment-replied'),
    threadId: CommentId,
    commentId: CommentId,
    reopened: z.boolean(),
  }),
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
  pages: PageStore;
  tasks: TaskStore;
  artifacts: ArtifactStore;
  comments: CommentStore;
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
    const watch = WATCHERS[name];
    if (!watch) return run();
    const finish = watch(stores, args);
    const result = run();
    // Writes must finish inside the call, or before and after say nothing.
    if (pending(result)) throw new Error(`${name} must not be async`);
    const change = finish();
    if (change) record(change);
    return result;
  };
}

/** The write tools whose changes are recorded. */
export const recordedTools = (): string[] => Object.keys(WATCHERS);

/** Looks before a call; the function it returns looks after and says what changed. */
type Watcher = (stores: Stores, args: unknown) => () => NewChange | undefined;

const WATCHERS: Record<string, Watcher | undefined> = {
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
  append_to_page: (stores, args) => pageEdit(stores, args, 'Added to'),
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
  update_task: ({ tasks }, args) => {
    const before = tasks.list();
    const target = findTask(tasks, field(args, 'task'));
    return () => {
      if (!target) return undefined;
      const after = tasks.list();
      const changed = taskChanges(before, after, target.id);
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

/**
 * Each task whose fields changed, with those fields before and after, in
 * the order to put them back: by status and old place, so each lands where
 * it was. Others only shift as one moves, so only a task whose status
 * changed, or whose own place did, moves back.
 */
function taskChanges(
  before: Task[],
  after: Task[],
  targetId: string,
): TaskChange[] {
  const now = new Map(after.map((t) => [t.id, t]));
  const changes: TaskChange[] = [];
  for (const old of before) {
    const task = now.get(old.id);
    if (!task) continue;
    const change: TaskChange = { id: old.id, before: {}, after: {} };
    for (const key of TRACKED) {
      // A move to another status goes back to its old place in it too.
      const moved = key === 'position' && old.status !== task.status;
      if (!moved && sameValue(old[key], task[key])) continue;
      setField(change.before, key, old);
      setField(change.after, key, task);
    }
    const shiftedOnly =
      old.id !== targetId &&
      Object.keys(change.before).length === 1 &&
      'position' in change.before;
    if (Object.keys(change.before).length > 0 && !shiftedOnly)
      changes.push(change);
  }
  const place = (c: TaskChange) => [
    c.before.status ?? c.after.status ?? '',
    c.before.position ?? 0,
  ];
  return changes.sort((a, b) => {
    const [sa, pa] = place(a);
    const [sb, pb] = place(b);
    return String(sa).localeCompare(String(sb)) || Number(pa) - Number(pb);
  });
}

function setField(
  into: TaskChange['before'],
  key: keyof TaskFields,
  from: TaskFields,
): void {
  (into as Record<string, unknown>)[key] = from[key];
}

/** Equal field values; labels and repeats compare by what they hold. */
export const sameValue = (a: unknown, b: unknown): boolean =>
  typeof a === 'object' && typeof b === 'object' && a !== null && b !== null
    ? JSON.stringify(a) === JSON.stringify(b)
    : a === b;

const FIELD_WORDS: [keyof TaskFields, string][] = [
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
function fieldWords({ before }: TaskChange, copied: boolean): string {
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
