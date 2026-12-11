import type { ModelInfo, Options } from '@anthropic-ai/claude-agent-sdk';
import {
  MAX_MODEL_LABEL_CHARS,
  MAX_RUN_MODELS,
  ModelId,
  type RunModel,
} from '@ariadne/contracts';
import { homedir } from 'node:os';

/**
 * Asks a Claude Code which models it offers. The real one is the Agent
 * SDK's `supportedModels()`, which starts Claude Code without asking a
 * model anything; tests fake it.
 */
export type AskClaudeModels = (options: Options) => Promise<ModelInfo[]>;

/** The Agent SDK's list, loaded on first use like its `query`. */
export const sdkModels: AskClaudeModels = async (options) => {
  const { query } = await import('@anthropic-ai/claude-agent-sdk');
  const signal = options.abortController?.signal;
  // No message is ever sent: the session only answers what it offers, and
  // its input ends when the listing is over.
  const nothing: AsyncIterable<never> = {
    [Symbol.asyncIterator]: () => ({
      next: () =>
        new Promise((resolve) =>
          signal?.addEventListener('abort', () =>
            resolve({ done: true, value: undefined }),
          ),
        ),
    }),
  };
  const session = query({ prompt: nothing, options });
  try {
    return await session.supportedModels();
  } finally {
    session.close();
  }
};

/** How long listing may take: within a desktop call's 10 s. */
const LIST_WAIT_MS = 9_000;

/** Where a Claude Code that lists its models is, and how it starts. */
export interface ClaudeModelSource {
  ask: AskClaudeModels;
  path: string;
  env: Record<string, string | undefined>;
  waitMs?: number;
}

/**
 * The models the user's Claude Code offers, Claude Code's default first, as
 * the pickers show them; undefined when it can't say (it failed, timed out
 * or listed none), and the pickers offer `CLAUDE_MODELS` instead.
 */
export async function listClaudeModels(
  source: ClaudeModelSource,
): Promise<RunModel[] | undefined> {
  const abort = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  try {
    const listed = await Promise.race([
      source.ask({
        pathToClaudeCodeExecutable: source.path,
        cwd: homedir(),
        env: source.env,
        abortController: abort,
        // The user's settings may narrow the list (`availableModels`), but
        // their MCP servers and hooks stay off, and nothing is kept.
        settingSources: ['user'],
        settings: { disableAllHooks: true },
        strictMcpConfig: true,
        mcpServers: {},
        persistSession: false,
      }),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(
          () => resolve(undefined),
          source.waitMs ?? LIST_WAIT_MS,
        );
      }),
    ]);
    const models = listed ? claudeModels(listed) : [];
    return models.length > 0 ? models : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
}

/**
 * Claude Code's list as the pickers show it: each model under its full id
 * (`claude-opus-5-5`, what usage prices and what the assistant always
 * stored), not its alias (`opus`), and named by its version ("Claude Opus
 * 5.5"). `default` is left out, since every picker offers Claude Code's own
 * default already; so are ids that are no model names and repeats.
 */
export function claudeModels(listed: readonly ModelInfo[]): RunModel[] {
  const models: RunModel[] = [];
  for (const model of listed) {
    // Another program's answer: a malformed row is left out, not the list.
    if (
      typeof model.value !== 'string' ||
      typeof model.displayName !== 'string' ||
      typeof model.description !== 'string'
    )
      continue;
    if (model.value === 'default') continue;
    const id = ModelId.safeParse(model.resolvedModel ?? model.value);
    if (!id.success || models.some((m) => m.id === id.data)) continue;
    models.push({ id: id.data, label: claudeLabel(model, id.data) });
    if (models.length === MAX_RUN_MODELS) break;
  }
  return models;
}

/**
 * A model's name with its version. Claude Code names it by family alone
 * ("Opus") and starts its description with the version ("Opus 5.5 · Best
 * for…"), which is taken when it starts with that family.
 */
function claudeLabel(model: ModelInfo, id: string): string {
  const family = model.displayName.trim();
  const versioned = model.description.split(' · ')[0]?.trim() ?? '';
  const name =
    family && versioned.startsWith(family) ? versioned : family || id;
  const label = name.startsWith('Claude') ? name : `Claude ${name}`;
  return label.slice(0, MAX_MODEL_LABEL_CHARS);
}
