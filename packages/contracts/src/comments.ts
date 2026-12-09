import { z } from 'zod';
import { PageId, PageVersionAuthor } from './pages.ts';

/** Name of the editor mark that ties a passage to its comment thread. */
export const COMMENT_MARK = 'comment';

export const CommentId = z.uuid();
export type CommentId = z.infer<typeof CommentId>;

/** Longest comment, in characters. */
export const MAX_COMMENT_CHARS = 10_000;

/** Longest passage kept with a thread, in characters. */
export const MAX_COMMENT_QUOTE = 2_000;

export const CommentBody = z
  .string()
  .max(MAX_COMMENT_CHARS)
  .transform((body) => body.trim())
  .pipe(z.string().min(1));

/** Who wrote a comment: the user, the AI panel or an outside agent. */
export const CommentAuthor = PageVersionAuthor;
export type CommentAuthor = z.infer<typeof CommentAuthor>;

/** One comment in a thread. */
export const Comment = z.object({
  id: CommentId,
  author: CommentAuthor,
  body: z.string(),
  createdAt: z.iso.datetime(),
});
export type Comment = z.infer<typeof Comment>;

/**
 * A thread on a passage: its first comment and the replies, oldest first.
 * Its id is the first comment's id, which the passage's mark carries.
 */
export const CommentThread = z.object({
  id: CommentId,
  pageId: PageId,
  /** The passage's text when the thread started. */
  quote: z.string(),
  resolvedAt: z.iso.datetime().nullable(),
  comments: z.array(Comment).min(1),
});
export type CommentThread = z.infer<typeof CommentThread>;

export const CommentMethods = {
  /** A page's threads, oldest first, resolved ones included. */
  'comments.list': {
    params: z.object({ pageId: PageId }),
    result: z.array(CommentThread),
  },
  /**
   * Starts a thread. The client has already marked the passage with `id`, so
   * the mark is undoable with the typing around it.
   */
  'comments.create': {
    params: z.object({
      pageId: PageId,
      id: CommentId,
      quote: z.string().max(MAX_COMMENT_QUOTE),
      body: CommentBody,
    }),
    result: CommentThread,
  },
  /** Adds a reply to a thread. A reply reopens a resolved thread. */
  'comments.reply': {
    params: z.object({ threadId: CommentId, body: CommentBody }),
    result: CommentThread,
  },
  /** Resolves a thread, or reopens it. */
  'comments.resolve': {
    params: z.object({ threadId: CommentId, resolved: z.boolean() }),
    result: CommentThread,
  },
  /**
   * Deletes one comment. Deleting a thread's first comment deletes the
   * thread; its mark then shows nothing.
   */
  'comments.delete': {
    params: z.object({ id: CommentId }),
    result: z.object({ deleted: z.boolean() }),
  },
} as const;

/** Events the host pushes about comments. */
export const CommentEvents = [
  /**
   * A page's comments changed. Sent to every client, the one that made the
   * change too, since its other windows share its connection.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('comments.changed'),
    data: z.object({ pageId: PageId }),
  }),
] as const;
