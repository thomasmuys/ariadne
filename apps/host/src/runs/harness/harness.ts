import {
  ModelId,
  type RunModel,
  type RunPermissionMode,
} from '@ariadne/contracts';
import type { Env } from '../../ai/sign-in-folder.ts';
import { isInside } from '../../projects.ts';
import type { LimitReport } from '../../usage/limit-reports.ts';
import type { UsageBatch, UsageReport } from '../../usage/reports.ts';
import type { NewEvent, NewFile } from '../records/records.ts';

/**
 * The seam between a run and the agent program it works with (Claude Code,
 * Codex). A harness starts the program, turns what it says into run events
 * and asks the user through the sink; the run's life (statuses, permission
 * requests, stopping, how it ended) stays with `Sessions`, the same for all.
 */

/** The user's answer to a tool call. */
export type ToolAnswer =
  | { allow: true }
  | {
      allow: false;
      /** Told to the agent, so it can do something else. */
      message: string;
      /** Also ends the agent's turn, when the run is ending. */
      interrupt?: boolean;
    };

/** What a harness reports about the run it works on. */
export interface HarnessSink {
  /** The agent's session id, which a reply later resumes. */
  session(id: string): void;
  /** Something about the run itself, such as which version started. */
  note(text: string): void;
  append(events: NewEvent[], files?: NewFile[]): void;
  /**
   * Asks the user about a tool call. Settles with their answer, or a denial
   * once the run ends or `signal` aborts.
   */
  ask(call: {
    tool: string;
    input: unknown;
    signal?: AbortSignal | undefined;
  }): Promise<ToolAnswer>;
  /**
   * A turn ended. `costUsd` is what this process has cost so far, when the
   * agent reports one.
   */
  turnEnded(end: {
    isError: boolean;
    text: string;
    turns: number;
    costUsd?: number | undefined;
  }): void;
  /** Tokens the agent reported spending, as each model turn ends. */
  usage(batch: UsageBatch): void;
  /**
   * What the working turn has spent so far, by model, for an agent that
   * tells only at the turn's end in `usage`: shown until that comes.
   */
  spending(reports: UsageReport[]): void;
  /**
   * The plan's usage windows the agent reported (Claude Code and Codex
   * do), a reached one meaning it stopped the run.
   */
  limits?(reports: LimitReport[]): void;
  /**
   * An error the agent reported, in words for the user. The run fails with
   * it unless a later turn ends well.
   */
  error(text: string): void;
  /** The run cannot go on (not installed, signed in with an API key). */
  fail(text: string): void;
  /**
   * The run went to a cloud session, which `url` opens: once the program
   * exits, the run works on in the cloud instead of being done.
   */
  handedOff(url: string): void;
}

/** The agent program working on one run. */
export interface HarnessProcess {
  /** Sends the user's next message. False once it takes no more. */
  send(text: string): boolean;
  /** Takes no more messages: it exits once its work is answered. */
  end(): void;
  /** Ends the program now. */
  abort(): void;
  /** Settles once the program has exited; rejects when it broke down. */
  readonly done: Promise<void>;
}

export interface HarnessStart {
  /** The folder the agent works in. */
  cwd: string;
  model: string | null;
  permissionMode: RunPermissionMode;
  /** The first message. */
  text: string;
  /**
   * The project's instructions (`ProjectInstructionsStore.forRun`), which
   * the agent gets through its own channel: Claude Code's system prompt,
   * Codex's developer instructions, or before the first message of a new
   * session for agents with neither.
   */
  instructions?: string | undefined;
  /**
   * The project's shared folder (#1181), which the agent may read and
   * write beside `cwd`: Claude Code's added directories, a Codex writable
   * root, or an ACP agent's additional directories when it takes them.
   */
  sharedFolder?: string | undefined;
  /** The agent's session to resume, if any. */
  resume?: string | undefined;
  /**
   * The branch a cloud run's agent is asked to push its work to, when it
   * has no way of its own to say where its work is (Codex).
   */
  cloudBranch?: string | undefined;
  /**
   * What the run's connection sets over the agent's own environment: an
   * added connection's sign-in folder; nothing for the harness's own.
   */
  env?: Env | undefined;
  /**
   * Ariadne's MCP server with a key of the run's own, given to the agent as
   * its `ariadne` server, in place of one the user set up. Left out, the
   * agent reaches Ariadne as the user's own agents do, if it was set up to.
   */
  mcp?: RunMcp | undefined;
}

/** Ariadne's MCP server as one run reaches it. */
export interface RunMcp {
  url: string;
  /** Sent as a bearer token. */
  token: string;
}

/**
 * The shared folder as an extra folder for an agent working in `cwd`: none
 * when it works inside it already.
 */
export function extraFolders({
  cwd,
  sharedFolder,
}: Pick<HarnessStart, 'cwd' | 'sharedFolder'>): string[] {
  return sharedFolder === undefined || isInside(cwd, sharedFolder)
    ? []
    : [sharedFolder];
}

/** The name agents know Ariadne's MCP server by, as `docs/mcp.md` sets it up. */
export const MCP_SERVER_NAME = 'ariadne';

export interface Harness {
  /** Its name in errors, such as `Claude Code`. */
  readonly name: string;
  /**
   * A resumed session gets the instructions anew through the agent's own
   * channel (Claude Code's system prompt, Codex's developer instructions);
   * others got them once, in their first message.
   */
  readonly freshInstructions?: boolean;
  /**
   * The longest first message, instructions included, it can start a new
   * session with; past it the session starts without the instructions.
   */
  readonly maxStartChars?: number;
  start(params: HarnessStart, sink: HarnessSink): HarnessProcess;
  /** The models it offers, its default first; none when it cannot say. */
  models(): Promise<RunModel[]>;
}

/**
 * The note a run gets when its agent starts: which version, and the model
 * it says it uses, so the run shows that even when it took the default.
 * Both come from the program, so a model that is not a model name is left out.
 */
export function startedNote(
  name: string,
  version: string | undefined,
  model: unknown,
): string {
  const program = version ? `${name} ${version}` : name;
  if (typeof model !== 'string') return `${program} started.`;
  // Claude Code names a long-context model with a suffix: `claude-opus-5-5[1m]`.
  const suffix = /\[[a-z0-9]{1,8}\]$/.exec(model)?.[0] ?? '';
  const named = ModelId.safeParse(model.slice(0, model.length - suffix.length));
  return named.success
    ? `${program} started with ${named.data}${suffix}.`
    : `${program} started.`;
}

/**
 * `text` with the project's `instructions` before it, for an agent that
 * gets them in its first message.
 */
export function withInstructions(
  text: string,
  instructions: string | undefined,
): string {
  return instructions
    ? `${instructions}\n\nThe user's message:\n\n${text}`
    : text;
}
