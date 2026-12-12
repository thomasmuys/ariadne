import { z } from 'zod';
import { Told } from './agent-told.ts';
import { ConnectionId, RunHarness } from './connection-ids.ts';
import { IdentityId } from './identities.ts';
import { ModelId } from './models.ts';
import { FolderPath, ProjectId } from './projects.ts';
import { TaskId } from './tasks.ts';

/**
 * Agent runs: a coding agent (Claude Code, Codex, or an ACP agent: Gemini
 * CLI, Antigravity CLI or GitHub Copilot CLI) working in a project's
 * folder, started from Ariadne. The host runs the user's own installed agent
 * on its own sign-in and subscription, never an API key, keeps runs going
 * when windows close, and stores every message so a run can be read back.
 */

export const RunId = z.uuid();
export type RunId = z.infer<typeof RunId>;

/** What the user sees of each harness, and how they differ. */
export const RUN_HARNESSES: Record<
  RunHarness,
  {
    /** The program's name, such as `Claude Code`. */
    name: string;
    /** Who speaks in a run's timeline. */
    speaker: string;
    /** The account it uses, after "your", such as `Claude subscription`. */
    account: string;
    /** The command that signs it in once, in a terminal. */
    signIn: string;
    /**
     * Whether a reply sent while it works reaches it at once. Codex and ACP
     * agents read one when their current turn ends.
     */
    repliesMidTurn: boolean;
  }
> = {
  claude: {
    name: 'Claude Code',
    speaker: 'Claude',
    account: 'Claude subscription',
    signIn: 'claude auth login',
    repliesMidTurn: true,
  },
  codex: {
    name: 'Codex',
    speaker: 'Codex',
    account: 'ChatGPT subscription',
    signIn: 'codex login',
    repliesMidTurn: false,
  },
  gemini: {
    name: 'Gemini CLI',
    speaker: 'Gemini',
    account: 'Google account',
    signIn: 'gemini',
    repliesMidTurn: false,
  },
  antigravity: {
    name: 'Antigravity CLI',
    speaker: 'Antigravity',
    account: 'Google account',
    signIn: 'agy',
    repliesMidTurn: false,
  },
  copilot: {
    name: 'Copilot CLI',
    speaker: 'Copilot',
    account: 'GitHub Copilot subscription',
    signIn: 'copilot login',
    repliesMidTurn: false,
  },
};

/**
 * Whether the installed Claude Code is signed in to the user's Claude
 * subscription, as `claude auth status` says:
 * - `signedIn`: runs can start.
 * - `signedOut`: nobody is signed in; `claude auth login` fixes it.
 * - `apiKey`: it would use an API key, which runs refuse.
 * - `notInstalled`: there is no Claude Code to ask.
 * - `unknown`: it did not answer in a form Ariadne reads (an old version).
 */
export const ClaudeSignIn = z.enum([
  'signedIn',
  'signedOut',
  'apiKey',
  'notInstalled',
  'unknown',
]);
export type ClaudeSignIn = z.infer<typeof ClaudeSignIn>;

/** Longest model name a picker shows, and most models it lists. */
export const MAX_MODEL_LABEL_CHARS = 100;
export const MAX_RUN_MODELS = 100;

/** A model a harness offers, as its picker shows it. */
export const RunModel = z.object({
  id: ModelId,
  label: z.string().max(MAX_MODEL_LABEL_CHARS + 1),
});
export type RunModel = z.infer<typeof RunModel>;

/** Longest prompt or reply, in characters. */
export const MAX_RUN_PROMPT_CHARS = 100_000;

export const RunPrompt = z
  .string()
  .max(MAX_RUN_PROMPT_CHARS)
  .transform((text) => text.trim())
  .pipe(z.string().min(1));

/**
 * - `queued`: waits in the queue for its turn.
 * - `running`: the agent is working.
 * - `waiting`: it asked for permission and waits for an answer.
 * - `done`: it finished its turn. A reply continues the same session.
 * - `failed`: it stopped on an error, such as not being signed in.
 * - `stopped`: the user stopped it.
 * - `interrupted`: the host stopped while it worked. A reply resumes it.
 * - `cloud`: handed to a cloud session, which works on without this
 *   computer. Its link opens it on claude.ai; a reply is sent to it there.
 */
export const RunStatus = z.enum([
  'queued',
  'running',
  'waiting',
  'done',
  'failed',
  'stopped',
  'interrupted',
  'cloud',
]);
export type RunStatus = z.infer<typeof RunStatus>;

/** Whether a status means the agent is still at work. */
export function isRunLive(status: RunStatus): boolean {
  return status === 'running' || status === 'waiting';
}

/**
 * What the agent may do without asking:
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

/**
 * Where a run's agent works: on this computer, or in a cloud session that
 * keeps going with the computer off (Claude Code or Codex, for a folder whose
 * repository is on GitHub).
 */
export const RunWhere = z.enum(['computer', 'cloud']);
export type RunWhere = z.infer<typeof RunWhere>;

/** The agents whose runs can work in the cloud: on claude.ai, on Codex Cloud. */
export type CloudHarness = Extract<RunHarness, 'claude' | 'codex'>;

/** Whether runs of `harness` can work in the cloud. */
export function hasCloud(harness: RunHarness): harness is CloudHarness {
  return harness === 'claude' || harness === 'codex';
}

/**
 * Whether the project lets runs of `harness` go to the cloud: each agent's
 * company (Anthropic, OpenAI) is agreed to on its own.
 */
export function cloudAllowed(
  project: { cloudRuns: boolean; codexCloudRuns: boolean },
  harness: CloudHarness,
): boolean {
  return harness === 'codex' ? project.codexCloudRuns : project.cloudRuns;
}

/**
 * Whether a folder can send a run to the cloud, and what the cloud will
 * start from:
 * - `ready`: its repository is on GitHub. `branch` is the branch checked
 *   out (null when HEAD is detached); `unpushed` counts its commits that are
 *   not on GitHub as far as Git last heard, and is null when the branch was
 *   never pushed. The cloud clones GitHub's copy, so those are left out.
 * - `unavailable`: it can't, and `reason` says why in words for the user.
 */
export const CloudReadiness = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('ready'),
    repository: z.string(),
    branch: z.string().nullable(),
    unpushed: z.number().int().nonnegative().nullable(),
  }),
  z.object({ state: z.literal('unavailable'), reason: z.string() }),
]);
export type CloudReadiness = z.infer<typeof CloudReadiness>;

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
  /** The folder the agent works in: one of the project's linked folders. */
  folder: FolderPath,
  /** The first line of the first prompt, shortened. */
  title: z.string(),
  harness: RunHarness,
  /**
   * The connection it runs on: the harness's own (whose id is the
   * harness's) or one the user added, with its own sign-in. Replies resume
   * on the same one, since the session lives in its sign-in folder.
   */
  connection: ConnectionId,
  /**
   * Who it works as: its project's identity when it first started, named
   * as it was then. Replies keep it. Null until a queued run starts, and
   * for runs from before identities.
   */
  identity: z.object({ id: IdentityId, name: z.string() }).nullable(),
  /**
   * Who its Git work is done as, taken from its identity when it first
   * started: the commit author (`Name <email>`) and the GitHub account it
   * pushes and opens pull requests as. Null where the identity leaves that
   * to the computer's own Git and `gh`, and for runs from before.
   */
  git: z
    .object({ author: z.string().nullable(), github: z.string().nullable() })
    .nullable(),
  /** Null for the harness's own default model. */
  model: ModelId.nullable(),
  permissionMode: RunPermissionMode,
  where: RunWhere,
  /** Where a cloud run is seen: its session on claude.ai, or Codex Cloud. */
  cloudUrl: z.string().nullable(),
  status: RunStatus,
  /** The agent's session (Codex's thread), set once it has started. Replies resume it. */
  sessionId: z.string().nullable(),
  /** Why the run failed, in words for the user. */
  error: z.string().nullable(),
  /**
   * What the run would have cost at API prices, as Claude Code reports it.
   * On a subscription nothing is billed per run; it shows the run's size.
   * Null for agents that report no cost (Codex, ACP agents).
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
  /**
   * The other run of a pair: the same prompt queued for a second agent, to
   * compare their work and keep the better one. Null for a run on its own.
   */
  pairedWith: RunId.nullable(),
  /** What its agent was last told of the project; null before it starts, and for older runs. */
  told: Told.nullable(),
  /** The instructions change the user dismissed (`toldKey`), or null. */
  toldDismissed: z.string().max(64).nullable(),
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
  /** Text the agent wrote. */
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
  /** The agent asked for permission, or got an answer. */
  z.object({
    ...EventBase,
    kind: z.literal('permission'),
    requestId: z.uuid(),
    tool: z.string(),
    answer: z.enum(['asked', 'allowed', 'denied']),
  }),
  /** Something about the run itself: started, stopped, interrupted. */
  z.object({ ...EventBase, kind: z.literal('note'), text: z.string() }),
  /** The end of a turn, with the agent's summary or the error. */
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
  /** The agent's own summary: the text of the run's last result. */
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

/** Most runs `runs.attention` returns. */
export const MAX_ATTENTION_RUNS = 50;

/** Most events one `runs.get` returns; `more` says there are others. */
export const MAX_RUN_EVENTS_PAGE = 500;

/** `runs.get`'s `before` for the newest page of a run's events. */
export const LATEST_RUN_EVENTS = Number.MAX_SAFE_INTEGER;

export const RunMethods = {
  /**
   * Runs, newest first, of one project or task when given: a task's are
   * those started for it and the one whose plan made it.
   */
  'runs.list': {
    params: z
      .object({
        projectId: ProjectId.optional(),
        taskId: TaskId.optional(),
      })
      .default({}),
    result: z.array(AgentRun),
  },
  /**
   * The runs that need a look, as `attentionRuns` orders them: those that
   * wait on the user, then those that ended after `since`. At most
   * `MAX_ATTENTION_RUNS`, so Home loads as fast with thousands of runs.
   */
  'runs.attention': {
    params: z.object({ since: z.iso.datetime() }),
    result: z.array(AgentRun).max(MAX_ATTENTION_RUNS),
  },
  /**
   * A run with its files and a page of its events after `after` (all when
   * left out), oldest first; `more` says newer ones remain. With `before`,
   * the newest page of the events between the two instead, still oldest
   * first, and `more` says older ones remain: `LATEST_RUN_EVENTS` as
   * `before` reads the end of a run, so a long one opens at once.
   */
  'runs.get': {
    params: z.object({
      id: RunId,
      after: z.number().int().nonnegative().default(0),
      before: z.number().int().positive().optional(),
    }),
    result: z.object({
      run: AgentRun,
      events: z.array(RunEvent),
      more: z.boolean(),
      files: z.array(RunFile),
    }),
  },
  /**
   * The models a harness offers, its default first. Asks the installed
   * program (Codex lists its own); an empty list when it is not installed or
   * not signed in, and the run uses the harness's default model.
   */
  'runs.models': {
    params: z.object({ harness: RunHarness }),
    result: z.object({ models: z.array(RunModel).max(MAX_RUN_MODELS) }),
  },
  /**
   * Starts an agent in one of the project's folders. `folder` may be left
   * out when the project links exactly one. Answers once the run is stored;
   * its events then arrive as `run.events` to clients that watch it.
   */
  'runs.start': {
    params: z.object({
      projectId: ProjectId,
      folder: FolderPath.optional(),
      taskId: TaskId.optional(),
      prompt: RunPrompt,
      /**
       * The agent; it signs in with the connection the project's identity
       * picks for it, when the run starts.
       */
      harness: RunHarness.default('claude'),
      model: ModelId.optional(),
      permissionMode: RunPermissionMode.default('acceptEdits'),
      /**
       * Waits in the queue instead of starting at once, and works on a new
       * branch in its own worktree. The folder must be in a Git repository.
       */
      queue: z.boolean().default(false),
      /**
       * Where it works. `cloud` takes Claude Code or Codex, starts at once (not with
       * `queue` or `alsoRun`), and needs the project's leave to send its
       * work to the cloud (`Project.cloudRuns`).
       */
      where: RunWhere.default('computer'),
      /**
       * Queues the same prompt for a second agent too, on a branch of its
       * own, as a pair to compare. Only with `queue`. Answers with the
       * first run; the second arrives as `runs.changed`.
       */
      alsoRun: z
        .object({ harness: RunHarness, model: ModelId.optional() })
        .optional(),
    }),
    result: AgentRun,
  },
  /**
   * Sends the user's reply. A working run gets it as its next message (and
   * any pending permission request is declined); a finished, stopped or
   * interrupted one resumes its session with it. A queued run that waits for
   * review is sent back: it goes through the queue again with the reply.
   */
  /**
   * Whether a run in this folder of the project can go to the cloud, and
   * what it would start from. `folder` may be left out as for `runs.start`.
   */
  'runs.cloudReadiness': {
    params: z.object({ projectId: ProjectId, folder: FolderPath.optional() }),
    result: CloudReadiness,
  },
  /**
   * Pushes the folder's branch to GitHub as the project's identity, so a
   * cloud run starts from it. Answers with the folder's readiness after.
   */
  'runs.pushForCloud': {
    params: z.object({ projectId: ProjectId, folder: FolderPath.optional() }),
    result: CloudReadiness,
  },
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
      /**
       * Told to the agent with a denial, so it can do something else.
       * Codex takes no reason; only Claude Code reads it.
       */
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
  /**
   * Keeps one run of a pair: accepts its work, keeping its branch, and
   * discards the other's branch and changes. Both must have stopped working.
   */
  'runs.keep': {
    params: z.object({ id: RunId }),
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
