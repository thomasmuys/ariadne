import { z } from 'zod';
import { ModelId } from './ai.ts';
import { FolderPath, ProjectId } from './projects.ts';
import { TaskId } from './tasks.ts';

/**
 * Agent runs: Claude Code working in a project's folder, started from
 * Ariadne. The host runs them through the Claude Agent SDK on the user's own
 * Claude Code sign-in, keeps them going when windows close, and stores every
 * message so a run can be read back later.
 */

export const RunId = z.uuid();
export type RunId = z.infer<typeof RunId>;

/** Longest prompt or reply, in characters. */
export const MAX_RUN_PROMPT_CHARS = 100_000;

export const RunPrompt = z
  .string()
  .max(MAX_RUN_PROMPT_CHARS)
  .transform((text) => text.trim())
  .pipe(z.string().min(1));

/**
 * - `queued`: waits in the queue for its turn.
 * - `running`: Claude Code is working.
 * - `waiting`: it asked for permission and waits for an answer.
 * - `done`: it finished its turn. A reply continues the same session.
 * - `failed`: it stopped on an error, such as not being signed in.
 * - `stopped`: the user stopped it.
 * - `interrupted`: the host stopped while it worked. A reply resumes it.
 */
export const RunStatus = z.enum([
  'queued',
  'running',
  'waiting',
  'done',
  'failed',
  'stopped',
  'interrupted',
]);
export type RunStatus = z.infer<typeof RunStatus>;

/** Whether a status means Claude Code is still at work. */
export function isRunLive(status: RunStatus): boolean {
  return status === 'running' || status === 'waiting';
}

/**
 * What Claude Code may do without asking:
 * - `ask`: nothing that changes files or runs commands.
 * - `acceptEdits`: edit files in the folder; commands still ask.
 * - `plan`: only read and plan, never change anything.
 */
export const RunPermissionMode = z.enum(['ask', 'acceptEdits', 'plan']);
export type RunPermissionMode = z.infer<typeof RunPermissionMode>;

/**
 * Where a queued run's work stands once it has stopped working:
 * - `pending`: waits for the user to look at its changes.
 * - `accepted`: its changes were committed and its branch kept (maybe with
 *   a pull request).
 * - `discarded`: its branch and changes were thrown away.
 */
export const RunReview = z.enum(['pending', 'accepted', 'discarded']);
export type RunReview = z.infer<typeof RunReview>;

/** Most queued runs that work at the same time. */
export const MAX_RUN_QUEUE_LIMIT = 5;
export const RunQueueLimit = z.number().int().min(1).max(MAX_RUN_QUEUE_LIMIT);

/** A tool call waiting for the user's yes or no. */
export const RunPermissionRequest = z.object({
  requestId: z.uuid(),
  /** The tool, such as `Bash` or `Write`. */
  tool: z.string(),
  /** The tool's input as JSON, shortened when long. */
  input: z.string(),
  at: z.iso.datetime(),
});
export type RunPermissionRequest = z.infer<typeof RunPermissionRequest>;

export const AgentRun = z.object({
  id: RunId,
  projectId: ProjectId.nullable(),
  taskId: TaskId.nullable(),
  /** The folder Claude Code works in: one of the project's linked folders. */
  folder: FolderPath,
  /** The first line of the first prompt, shortened. */
  title: z.string(),
  /** Null for Claude Code's own default model. */
  model: ModelId.nullable(),
  permissionMode: RunPermissionMode,
  status: RunStatus,
  /** Claude Code's session, set once it has started. Replies resume it. */
  sessionId: z.string().nullable(),
  /** Why the run failed, in words for the user. */
  error: z.string().nullable(),
  /**
   * What the run would have cost at API prices, as Claude Code reports it.
   * On a subscription nothing is billed per run; it shows the run's size.
   */
  costUsd: z.number().nonnegative().nullable(),
  /** Tool calls waiting for an answer, oldest first. Only while `waiting`. */
  pending: z.array(RunPermissionRequest),
  /**
   * The Git branch a queued run works on, in its own worktree so runs never
   * get in each other's way or the user's. Null for runs started at once.
   */
  branch: z.string().nullable(),
  /** Where a queued run's changes stand; null until it first stops working. */
  review: RunReview.nullable(),
  /** The pull request opened when the run was accepted, if one was. */
  pullRequestUrl: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** When it last stopped working, if it has. */
  endedAt: z.iso.datetime().nullable(),
});
export type AgentRun = z.infer<typeof AgentRun>;

const EventBase = {
  /** Increases within a run; ask for events after one to catch up. */
  id: z.number().int().positive(),
  runId: RunId,
  at: z.iso.datetime(),
};

/** One thing that happened in a run, in order. */
export const RunEvent = z.discriminatedUnion('kind', [
  /** A prompt or reply from the user. */
  z.object({ ...EventBase, kind: z.literal('user'), text: z.string() }),
  /** Text Claude wrote. */
  z.object({ ...EventBase, kind: z.literal('text'), text: z.string() }),
  /** A tool call. `input` is JSON, shortened when long. */
  z.object({
    ...EventBase,
    kind: z.literal('tool'),
    toolUseId: z.string(),
    name: z.string(),
    input: z.string(),
  }),
  /** What a tool call returned, shortened when long. */
  z.object({
    ...EventBase,
    kind: z.literal('toolResult'),
    toolUseId: z.string(),
    text: z.string(),
    isError: z.boolean(),
  }),
  /** Claude Code asked for permission, or got an answer. */
  z.object({
    ...EventBase,
    kind: z.literal('permission'),
    requestId: z.uuid(),
    tool: z.string(),
    answer: z.enum(['asked', 'allowed', 'denied']),
  }),
  /** Something about the run itself: started, stopped, interrupted. */
  z.object({ ...EventBase, kind: z.literal('note'), text: z.string() }),
  /** The end of a turn, with Claude's summary or the error. */
  z.object({
    ...EventBase,
    kind: z.literal('result'),
    text: z.string(),
    isError: z.boolean(),
    turns: z.number().int().nonnegative(),
  }),
]);
export type RunEvent = z.infer<typeof RunEvent>;

/** A file a run wrote or edited, as seen in its tool calls. */
export const RunFile = z.object({
  /** Relative to the run's folder, or absolute when outside it. */
  path: z.string(),
  change: z.enum(['written', 'edited']),
  /** When the run last touched it. */
  at: z.iso.datetime(),
});
export type RunFile = z.infer<typeof RunFile>;

/** How many lines of a file a review diff adds and removes. */
export const RunDiffFile = z.object({
  path: z.string(),
  /** Null for binary files. */
  added: z.number().int().nonnegative().nullable(),
  removed: z.number().int().nonnegative().nullable(),
});
export type RunDiffFile = z.infer<typeof RunDiffFile>;

/** Longest diff `runs.review` returns, in characters. */
export const MAX_RUN_DIFF_CHARS = 400_000;

/** What a queued run did, for the user to accept, send back or discard. */
export const RunReviewDetails = z.object({
  /** Claude's own summary: the text of the run's last result. */
  summary: z.string().nullable(),
  files: z.array(RunDiffFile),
  /** The changes as a unified diff, against where the branch started. */
  diff: z.string(),
  /** True when `diff` was cut at `MAX_RUN_DIFF_CHARS`. */
  truncated: z.boolean(),
  /** The last test or check command the run ran, and what it printed. */
  tests: z
    .object({ command: z.string(), output: z.string(), isError: z.boolean() })
    .nullable(),
});
export type RunReviewDetails = z.infer<typeof RunReviewDetails>;

/** Most events one `runs.get` returns; `more` says there are others. */
export const MAX_RUN_EVENTS_PAGE = 500;

export const RunMethods = {
  /** Runs, newest first, of one project or task when given. */
  'runs.list': {
    params: z
      .object({
        projectId: ProjectId.optional(),
        taskId: TaskId.optional(),
      })
      .default({}),
    result: z.array(AgentRun),
  },
  /** A run with its events after `after` (all when left out) and its files. */
  'runs.get': {
    params: z.object({
      id: RunId,
      after: z.number().int().nonnegative().default(0),
    }),
    result: z.object({
      run: AgentRun,
      events: z.array(RunEvent),
      more: z.boolean(),
      files: z.array(RunFile),
    }),
  },
  /**
   * Starts Claude Code in one of the project's folders. `folder` may be left
   * out when the project links exactly one. Answers once the run is stored;
   * its events then arrive as `run.events` to clients that watch it.
   */
  'runs.start': {
    params: z.object({
      projectId: ProjectId,
      folder: FolderPath.optional(),
      taskId: TaskId.optional(),
      prompt: RunPrompt,
      model: ModelId.optional(),
      permissionMode: RunPermissionMode.default('acceptEdits'),
      /**
       * Waits in the queue instead of starting at once, and works on a new
       * branch in its own worktree. The folder must be in a Git repository.
       */
      queue: z.boolean().default(false),
    }),
    result: AgentRun,
  },
  /**
   * Sends the user's reply. A working run gets it as its next message (and
   * any pending permission request is declined); a finished, stopped or
   * interrupted one resumes its session with it. A queued run that waits for
   * review is sent back: it goes through the queue again with the reply.
   */
  'runs.reply': {
    params: z.object({ id: RunId, text: RunPrompt }),
    result: AgentRun,
  },
  /**
   * Stops a working run, or takes a queued one out of the queue. Does
   * nothing to one that is neither.
   */
  'runs.stop': {
    params: z.object({ id: RunId }),
    result: AgentRun,
  },
  /** Answers a permission request. False when it was no longer waiting. */
  'runs.answer': {
    params: z.object({
      id: RunId,
      requestId: z.uuid(),
      allow: z.boolean(),
      /** Told to Claude with a denial, so it can do something else. */
      message: z.string().max(10_000).optional(),
    }),
    result: z.object({ answered: z.boolean() }),
  },
  /** A queued run's changes, summary and test output, for review. */
  'runs.review': {
    params: z.object({ id: RunId }),
    result: RunReviewDetails,
  },
  /**
   * Accepts a queued run's work: commits what it left uncommitted on its
   * branch and removes its worktree, keeping the branch. With `pullRequest`
   * it also pushes the branch and opens a pull request with `gh`.
   */
  'runs.accept': {
    params: z.object({ id: RunId, pullRequest: z.boolean().default(false) }),
    result: AgentRun,
  },
  /** Throws a queued run's work away: its worktree and its branch. */
  'runs.discard': {
    params: z.object({ id: RunId }),
    result: AgentRun,
  },
  /** How many queued runs work at the same time. */
  'runs.queueLimit': {
    params: z.object({}).default({}),
    result: z.object({ limit: RunQueueLimit }),
  },
  'runs.setQueueLimit': {
    params: z.object({ limit: RunQueueLimit }),
    result: z.object({ limit: RunQueueLimit }),
  },
  /** The runs whose `run.events` this client wants. Replaces the last list. */
  'runs.watch': {
    params: z.object({ ids: z.array(RunId).max(100) }),
    result: z.object({ watching: z.number().int().nonnegative() }),
  },
} as const;

/** Events the host pushes about runs. */
export const RunEvents = [
  /**
   * A run started, changed status or finished. Sent to every client, the one
   * that started it too, since its other windows share its connection.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('runs.changed'),
    data: z.object({ run: AgentRun }),
  }),
  /** New events in a run, with files it newly touched. To watchers only. */
  z.object({
    type: z.literal('event'),
    event: z.literal('run.events'),
    data: z.object({
      runId: RunId,
      events: z.array(RunEvent),
      files: z.array(RunFile),
    }),
  }),
] as const;
