import type {
  Options,
  PermissionMode,
  PermissionResult,
  SDKMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import type { RunModel, RunPermissionMode } from '@ariadne/contracts';
import { randomUUID } from 'node:crypto';
import { signInProblem, type RunQuery } from '../../claude-code/claude-code.ts';
import { NO_CLAUDE_TEXT } from '../../claude-code/claude-program.ts';
import {
  listClaudeModels,
  sdkModels,
  type AskClaudeModels,
} from '../../claude-code/claude-models.ts';
import { InputQueue } from '../../claude-code/input-queue.ts';
import { ClaudeTurnUsage } from '../../usage/claude-turn.ts';
import { claudeLimit } from '../../usage/limit-reports.ts';
import { claudeUsage } from '../../usage/reports.ts';
import {
  assistantEvents,
  resultEvent,
  toolResultEvents,
  type ResultMessage,
} from './claude-messages.ts';
import {
  extraFolders,
  MCP_SERVER_NAME,
  startedNote,
  type Harness,
  type HarnessProcess,
  type HarnessSink,
  type HarnessStart,
  type ToolAnswer,
} from './harness.ts';

const SDK_MODES: Record<RunPermissionMode, PermissionMode> = {
  ask: 'default',
  acceptEdits: 'acceptEdits',
  plan: 'plan',
};

export interface ClaudeOptions {
  query: RunQuery;
  /** Looks for the Claude Code to start, before each start. */
  path: () => Promise<string | undefined>;
  env: Record<string, string | undefined>;
  /** Asks Claude Code for its models: the Agent SDK's, unless a test's. */
  askModels?: AskClaudeModels | undefined;
}

/** Least time between two showings of a working turn's spending. */
const SPENDING_EVERY_MS = 250;

/** Claude Code through the Agent SDK, on the user's own sign-in. */
export class ClaudeHarness implements Harness {
  readonly name = 'Claude Code';
  readonly freshInstructions = true;
  readonly #options: ClaudeOptions;

  constructor(options: ClaudeOptions) {
    this.#options = options;
  }

  /**
   * The models the user's Claude Code lists, its default first; none when
   * it can't say, and the pickers offer the current family instead.
   */
  async models(): Promise<RunModel[]> {
    const path = await this.#options.path();
    if (!path) return [];
    const listed = await listClaudeModels({
      ask: this.#options.askModels ?? sdkModels,
      path,
      env: this.#options.env,
    });
    return listed ?? [];
  }

  start(params: HarnessStart, sink: HarnessSink): HarnessProcess {
    return new ClaudeProcess(this.#options, params, sink);
  }
}

/** One Claude Code process, working on one run. */
class ClaudeProcess implements HarnessProcess {
  readonly done: Promise<void>;
  readonly #sink: HarnessSink;
  readonly #cwd: string;
  readonly #input = new InputQueue();
  readonly #abort = new AbortController();
  /** User messages sent that no turn has answered yet. */
  readonly #unanswered = new Set<string>();
  /** What the working turn spent so far, until its result counts it. */
  readonly #spent = new ClaudeTurnUsage();
  /** When the working turn's spending was last shown, and the next showing. */
  #shownAt = 0;
  #showing: NodeJS.Timeout | undefined;

  constructor(harness: ClaudeOptions, params: HarnessStart, sink: HarnessSink) {
    this.#sink = sink;
    this.#cwd = params.cwd;
    this.send(params.text);
    const options: Options = {
      cwd: params.cwd,
      abortController: this.#abort,
      permissionMode: SDK_MODES[params.permissionMode],
      canUseTool: async (tool, input, { signal }) =>
        permission(await sink.ask({ tool, input, signal }), input),
      // The user's and the folder's settings, CLAUDE.md and MCP servers
      // load as they do in a terminal.
      settingSources: ['user', 'project', 'local'],
      systemPrompt: {
        type: 'preset',
        preset: 'claude_code',
        ...(params.instructions ? { append: params.instructions } : {}),
      },
      env: { ...harness.env, ...params.env },
      additionalDirectories: extraFolders(params),
      // Named as the user's own Ariadne server, so the agent sees it once.
      ...(params.mcp
        ? {
            mcpServers: {
              [MCP_SERVER_NAME]: {
                type: 'http',
                url: params.mcp.url,
                headers: { Authorization: `Bearer ${params.mcp.token}` },
              },
            },
          }
        : {}),
      ...(params.model ? { model: params.model } : {}),
      ...(params.resume ? { resume: params.resume } : {}),
    };
    this.done = this.#run(harness, options);
  }

  send(text: string): boolean {
    const uuid = randomUUID();
    const message: SDKUserMessage = {
      type: 'user',
      message: { role: 'user', content: text },
      parent_tool_use_id: null,
      uuid,
      origin: { kind: 'human' },
    };
    if (!this.#input.push(message)) return false;
    this.#unanswered.add(uuid);
    return true;
  }

  end(): void {
    this.#input.end();
  }

  abort(): void {
    this.#input.end();
    this.#abort.abort();
  }

  async #run(harness: ClaudeOptions, options: Options): Promise<void> {
    try {
      const path = await harness.path();
      if (!path) {
        this.#sink.fail(NO_CLAUDE_TEXT);
        return;
      }
      if (this.#abort.signal.aborted) return;
      for await (const message of harness.query({
        prompt: this.#input,
        options: { ...options, pathToClaudeCodeExecutable: path },
      })) {
        this.#handle(message);
      }
    } catch (error) {
      // Leave nothing running when the run cannot follow it any more.
      this.#abort.abort();
      throw error;
    } finally {
      this.#input.end();
      // A turn stopped or broken off before its result still spent this.
      if (this.#spent.spent) this.#sink.usage(this.#spent.unfinished());
      this.#endSpending();
    }
  }

  #handle(message: SDKMessage): void {
    if (
      'session_id' in message &&
      typeof message.session_id === 'string' &&
      message.session_id
    )
      this.#sink.session(message.session_id);

    if (message.type === 'system' && message.subtype === 'init') {
      this.#sink.note(
        startedNote('Claude Code', message.claude_code_version, message.model),
      );
      // End the run before its first request rather than bill an API account.
      const problem = signInProblem(message.apiKeySource);
      if (problem) this.#sink.fail(problem);
    } else if (message.type === 'assistant') {
      if (this.#spent.add(message.message)) this.#showSpending();
      const { events, files, error } = assistantEvents(message, this.#cwd);
      if (error) this.#sink.error(error);
      this.#sink.append(events, files);
    } else if (message.type === 'user') {
      this.#sink.append(toolResultEvents(message));
    } else if (message.type === 'result') {
      this.#onResult(message);
    } else if (message.type === 'rate_limit_event') {
      const limit = claudeLimit(message.rate_limit_info);
      if (limit) this.#sink.limits?.([limit]);
    }
  }

  /**
   * Shows what the working turn spent, at most every `SPENDING_EVERY_MS`:
   * a long turn sends many replies, and each showing sums the run anew.
   */
  #showSpending(): void {
    if (this.#showing) return;
    const show = () => {
      this.#showing = undefined;
      this.#shownAt = Date.now();
      this.#sink.spending(this.#spent.reports());
    };
    const wait = this.#shownAt + SPENDING_EVERY_MS - Date.now();
    if (wait <= 0) show();
    else this.#showing = setTimeout(show, wait).unref();
  }

  /** The turn ended: its spending is counted, or kept, elsewhere. */
  #endSpending(): void {
    clearTimeout(this.#showing);
    this.#showing = undefined;
    this.#spent.clear();
  }

  #onResult(message: ResultMessage): void {
    const { isError, text, turns } = resultEvent(message);
    this.#endSpending();
    this.#sink.usage(claudeUsage(message.modelUsage));
    this.#sink.turnEnded({
      isError,
      text,
      turns,
      costUsd: message.total_cost_usd,
    });
    // The turn answered these messages. Once nothing is left unanswered,
    // end the input so Claude Code exits instead of waiting.
    // Claude Code may not echo the ids; then count everything answered
    // rather than wait for an answer that never comes.
    const answered =
      'user_message_uuids' in message ? message.user_message_uuids : undefined;
    if (answered?.some((uuid) => this.#unanswered.has(uuid)))
      for (const uuid of answered) this.#unanswered.delete(uuid);
    else this.#unanswered.clear();
    if (this.#unanswered.size === 0) this.#input.end();
  }
}

/** The Agent SDK's form of the user's answer. */
function permission(
  answer: ToolAnswer,
  input: Record<string, unknown>,
): PermissionResult {
  if (answer.allow) return { behavior: 'allow', updatedInput: input };
  return {
    behavior: 'deny',
    message: answer.message,
    ...(answer.interrupt ? { interrupt: true } : {}),
  };
}
