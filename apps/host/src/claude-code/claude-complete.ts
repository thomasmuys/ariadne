import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import {
  claudeEnv,
  claudeErrorText,
  defaultQuery,
  signInProblem,
  type RunQuery,
} from './claude-code.ts';
import { findClaude, NO_CLAUDE_TEXT } from './claude-program.ts';
import { InputQueue } from './input-queue.ts';

/** How the host reaches the user's own signed-in Claude Code. */
export interface ClaudeAccess {
  query: RunQuery;
  /** Looked for at each call, so installing Claude Code needs no restart. */
  claudePath: () => Promise<string | undefined>;
  env: Record<string, string | undefined>;
}

/** The installed Claude Code, or a stand-in's `query` and path in tests. */
export function claudeAccess(
  standIn: { query?: RunQuery; findClaudePath?: () => Promise<string> } = {},
): ClaudeAccess {
  const path = process.env['ARIADNE_CLAUDE_PATH'] || undefined;
  return {
    query: standIn.query ?? defaultQuery,
    claudePath:
      standIn.findClaudePath ??
      (path ? () => Promise.resolve(path) : () => findClaude()),
    env: claudeEnv(process.env),
  };
}

/** A single answer without tools, which the host asks for itself. */
export interface ClaudeCompletion {
  model: string;
  instructions: string;
  prompt: string;
  /** Most text kept. */
  maxChars: number;
  signal?: AbortSignal | undefined;
  /** How long the answer may take before it counts as stalled. */
  timeoutMs?: number;
  /** Takes each piece of text as it streams in, for an answer shown live. */
  onText?: ((text: string) => void) | undefined;
}

/** Long enough for a thinking model; a stalled Claude Code ends here. */
const DEFAULT_TIMEOUT_MS = 180_000;

/**
 * Claude Code's words for runs and the assistant say to reply; a completion
 * is asked again with a button.
 */
const forCompletion = (text: string) =>
  text.replaceAll('reply to try again', 'try again');

/** Why a completion failed, in words for the user. */
export class ClaudeCompletionError extends Error {}

/**
 * Asks Claude Code one question with no tools at all: no file, shell, web or
 * MCP tools, no user settings and no saved session, so it only answers from
 * the prompt. It runs on the user's Claude subscription and refuses to go on
 * with an API key, like runs and the assistant.
 */
export async function claudeComplete(
  access: ClaudeAccess,
  {
    model,
    instructions,
    prompt,
    maxChars,
    signal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    onText,
  }: ClaudeCompletion,
): Promise<string> {
  const claudePath = await access.claudePath();
  if (!claudePath)
    throw new ClaudeCompletionError(forCompletion(NO_CLAUDE_TEXT));
  const abort = new AbortController();
  const stop = () => abort.abort();
  const state = { timedOut: false };
  const timer = setTimeout(() => {
    state.timedOut = true;
    abort.abort();
  }, timeoutMs);
  if (signal?.aborted) stop();
  signal?.addEventListener('abort', stop, { once: true });
  const input = new InputQueue();
  input.push({
    type: 'user',
    message: { role: 'user', content: prompt },
    parent_tool_use_id: null,
    uuid: randomUUID(),
    origin: { kind: 'human' },
  });
  const options: Options = {
    cwd: tmpdir(),
    env: access.env,
    abortController: abort,
    pathToClaudeCodeExecutable: claudePath,
    systemPrompt: instructions,
    model,
    tools: [],
    settingSources: [],
    strictMcpConfig: true,
    mcpServers: {},
    persistSession: false,
    ...(onText ? { includePartialMessages: true } : {}),
    maxTurns: 1,
    // Every tool is refused; there are none to ask for anyway.
    canUseTool: () =>
      Promise.resolve({ behavior: 'deny', message: 'No tools here.' }),
  };
  const answer = new Answer(maxChars, onText);
  try {
    for await (const message of access.query({ prompt: input, options })) {
      if (answer.read(message)) break;
    }
  } catch (caught) {
    if (!abort.signal.aborted) answer.failed(caught);
  } finally {
    clearTimeout(timer);
    input.end();
    signal?.removeEventListener('abort', stop);
    // Leave nothing running once the answer is read.
    abort.abort();
  }
  if (signal?.aborted) throw new ClaudeCompletionError('Stopped.');
  if (state.timedOut)
    throw new ClaudeCompletionError(
      'Claude Code stopped responding. Try again.',
    );
  return answer.text();
}

/** What Claude Code answered so far, and why it failed if it did. */
class Answer {
  readonly #texts: string[] = [];
  readonly #maxChars: number;
  readonly #onText: ((text: string) => void) | undefined;
  #length = 0;
  #error: string | undefined;

  constructor(maxChars: number, onText?: (text: string) => void) {
    this.#maxChars = maxChars;
    this.#onText = onText;
  }

  /** Takes one message; true once there is nothing more to read. */
  read(message: SDKMessage): boolean {
    if (message.type === 'system' && message.subtype === 'init') {
      // Stop before the first request rather than bill an API account.
      this.#error = signInProblem(message.apiKeySource);
    } else if (message.type === 'stream_event') {
      const { event } = message;
      if (
        event.type === 'content_block_delta' &&
        event.delta.type === 'text_delta'
      )
        this.#onText?.(event.delta.text);
    } else if (message.type === 'assistant') {
      if (message.error) this.#error = claudeErrorText(message.error);
      for (const block of message.message.content)
        if (block.type === 'text') this.#add(block.text);
    } else if (message.type === 'result') {
      this.#error ??= resultError(message);
      return true;
    }
    return this.#error !== undefined || this.#length >= this.#maxChars;
  }

  failed(caught: unknown): void {
    this.#error ??= `Claude Code stopped: ${caught instanceof Error ? caught.message : String(caught)}`;
  }

  /** The answer, or throws why there is none. */
  text(): string {
    if (this.#error !== undefined)
      throw new ClaudeCompletionError(forCompletion(this.#error));
    return this.#texts.join('\n\n').slice(0, this.#maxChars);
  }

  #add(text: string): void {
    this.#texts.push(text);
    this.#length += text.length;
  }
}

/** Why a result message says Claude Code failed; undefined when it did not. */
function resultError(
  message: Extract<SDKMessage, { type: 'result' }>,
): string | undefined {
  if (message.subtype !== 'success')
    return message.errors.join('\n') || 'Claude Code failed.';
  if (message.is_error) return message.result || 'Claude Code failed.';
  return undefined;
}
