import {
  PAGE_CONTENT_FIELD,
  TaskCommentId,
  type Task,
  type TaskActivityEntry,
  type TaskComment,
} from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as Y from 'yjs';
import { z } from 'zod';
import type { FileLookup } from '../../files/markdown.ts';
import { fromMarkdown } from '../../markdown/parse.ts';
import { toMarkdown } from '../../markdown/write.ts';
import { labelNames } from '../label-names.ts';
import type { TaskStore } from '../store.ts';
import { TaskRef } from './args.ts';
import { text, type ToolResult } from './text.ts';

/** Longest comment an agent may write, in Markdown. */
const MAX_COMMENT_MARKDOWN = 20_000;

const Body = z
  .string()
  .trim()
  .min(1)
  .max(MAX_COMMENT_MARKDOWN)
  .describe(
    'The comment in Markdown. Link a page as [Title](ariadne:page/<id>) and mention a task as [T-12 Title](ariadne:task/<id>).',
  );

const CommentRef = TaskCommentId.describe(
  'The comment id, as read_task_activity or add_task_comment gave it',
);

const AddInput = { task: TaskRef, body: Body };
const EditInput = { comment: CommentRef, body: Body };

/** What the comment tools work with. */
export interface CommentTools {
  tasks: TaskStore;
  files?: FileLookup | undefined;
  /** Who the caller is: comments are theirs, and only theirs change. */
  origin: unknown;
  /** Turns the store's errors into failures the agent can read. */
  guard: <A>(run: (args: A) => ToolResult) => (args: A) => ToolResult;
}

/** Markdown an agent wrote as the Yjs state the app edits. */
function markdownState(
  markdown: string,
  { tasks, files }: Pick<CommentTools, 'tasks' | 'files'>,
): Uint8Array {
  const blocks = fromMarkdown(markdown, { labels: labelNames(tasks), files });
  const doc = new Y.Doc();
  try {
    doc.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, blocks);
    return Y.encodeStateAsUpdate(doc);
  } finally {
    doc.destroy();
  }
}

/**
 * Turns comments' words into Markdown, with the tasks they mention named
 * as they are now (read once, for all of them).
 */
export function commentReader(
  tasks: TaskStore,
): (comment: TaskComment) => string {
  let byId: Map<string, Task> | undefined;
  const taskOf = (id: string) => {
    byId ??= new Map(tasks.list().map((task) => [task.id, task]));
    return byId.get(id);
  };
  const labels = labelNames(tasks);
  return (comment) => {
    if (!comment.state) return '';
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, Buffer.from(comment.state, 'base64'));
      return toMarkdown(doc, { taskOf, labels });
    } finally {
      doc.destroy();
    }
  };
}

/** The task a comment's entry is on, as `T-3 “Title”`. */
function onTask(tasks: TaskStore, entry: TaskActivityEntry): string {
  const task = tasks.get(entry.taskId);
  return `${task.key} “${task.title}”`;
}

/**
 * Tools to comment on tasks. A comment shows in the task's Activity under
 * the caller's name; the caller may edit or delete only its own.
 */
export function registerCommentTools(
  server: McpServer,
  tools: CommentTools,
): void {
  const { tasks, origin, guard } = tools;
  server.registerTool(
    'add_task_comment',
    {
      title: 'Comment on a task',
      description:
        "Add a comment to a task, in Markdown. It shows in the task's Activity under your name, for the user and other agents to read with read_task_activity. Returns the comment's id, to edit or delete it later.",
      inputSchema: AddInput,
    },
    guard(({ task, body }: { task: string; body: string }) => {
      const { id } = tasks.find(task);
      const entry = tasks.comments.add(id, markdownState(body, tools), origin);
      return text(
        `Commented on ${onTask(tasks, entry)} (comment id: ${entry.comment?.id ?? ''}).`,
      );
    }),
  );

  server.registerTool(
    'edit_task_comment',
    {
      title: 'Edit task comment',
      description:
        'Replace the words of a comment you wrote on a task, in Markdown. Comments by the user or other agents cannot be changed.',
      inputSchema: EditInput,
    },
    guard(({ comment, body }: { comment: string; body: string }) => {
      const entry = tasks.comments.edit(
        comment,
        markdownState(body, tools),
        origin,
      );
      return text(`Edited your comment on ${onTask(tasks, entry)}.`);
    }),
  );

  server.registerTool(
    'delete_task_comment',
    {
      title: 'Delete task comment',
      description:
        "Delete a comment you wrote on a task. The task's Activity then says a comment was deleted. Comments by the user or other agents cannot be deleted.",
      inputSchema: { comment: CommentRef },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    guard(({ comment }: { comment: string }) => {
      const entry = tasks.comments.delete(comment, origin);
      return text(`Deleted your comment on ${onTask(tasks, entry)}.`);
    }),
  );
}
