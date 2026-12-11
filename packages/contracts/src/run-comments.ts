import { z } from 'zod';
import { AgentRun, MAX_RUN_PROMPT_CHARS, RunId } from './runs.ts';

/**
 * Review comments: notes the user leaves on lines of a run's changes while
 * it waits for review. They stay as drafts, across restarts, until the user
 * sends the review: then they go to the agent as one message, with each
 * comment's file, lines and code, and fold away as sent.
 */

export const RunCommentId = z.uuid();
export type RunCommentId = z.infer<typeof RunCommentId>;

/** Longest comment, in characters. */
export const MAX_RUN_COMMENT_CHARS = 10_000;

/** Most comments a run keeps waiting to be sent. */
export const MAX_RUN_DRAFT_COMMENTS = 100;

/** Most diff lines a comment quotes; longer ranges keep their first and last halves. */
export const MAX_RUN_COMMENT_QUOTE_LINES = 40;

/** Most diff lines one comment may span. */
export const MAX_RUN_COMMENT_SPAN = 2_000;

export const RunCommentText = z
  .string()
  .max(MAX_RUN_COMMENT_CHARS)
  .transform((text) => text.trim())
  .pipe(z.string().min(1, 'Write something to comment.'));

/** A line of the diff: its number after the change, or before for a removed one. */
export const RunCommentLine = z.object({
  side: z.enum(['old', 'new']),
  line: z.number().int().positive(),
});
export type RunCommentLine = z.infer<typeof RunCommentLine>;

/** The lines a comment is on: `from` to `to` in the file's diff, inclusive. */
const CommentPlace = {
  /** The file, as the diff names it. */
  path: z.string().min(1).max(4_096),
  from: RunCommentLine,
  to: RunCommentLine,
};

export const RunComment = z.object({
  id: RunCommentId,
  runId: RunId,
  ...CommentPlace,
  /** The diff lines it is on, as `git diff` prints them, when written. */
  quote: z.string(),
  text: z.string(),
  createdAt: z.iso.datetime(),
  /** When it went to the agent with a review; null while still a draft. */
  sentAt: z.iso.datetime().nullable(),
});
export type RunComment = z.infer<typeof RunComment>;

export const RunCommentMethods = {
  /**
   * A run's comments, drafts and sent ones, in the order the diff shows
   * them: by file, then by line.
   */
  'runComments.list': {
    params: z.object({ id: RunId }),
    result: z.array(RunComment),
  },
  /**
   * Comments on lines of a run that waits for review. The lines must be in
   * its changes as `runs.review` shows them; the host quotes them.
   */
  'runComments.add': {
    params: z.object({ runId: RunId, ...CommentPlace, text: RunCommentText }),
    result: RunComment,
  },
  /** Changes a comment not sent yet. */
  'runComments.edit': {
    params: z.object({ id: RunCommentId, text: RunCommentText }),
    result: RunComment,
  },
  /** Deletes a comment. Answers with it, so the app can put it back. */
  'runComments.delete': {
    params: z.object({ id: RunCommentId }),
    result: RunComment,
  },
  /**
   * Sends a run that waits for review back to work, with its draft comments
   * and `note` as one message (as `runs.reply` sends text); the comments
   * are then sent. Needs a comment or a note.
   */
  'runComments.send': {
    params: z.object({
      id: RunId,
      note: z.string().max(MAX_RUN_PROMPT_CHARS).default(''),
    }),
    result: AgentRun,
  },
} as const;

export const RunCommentEvents = [
  /** A run's comments changed. Sent to every client, the one that asked too. */
  z.object({
    type: z.literal('event'),
    event: z.literal('runComments.changed'),
    data: z.object({ runId: RunId }),
  }),
] as const;
