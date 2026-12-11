import type {
  AssistantChoice,
  ConnectionId,
  ConnectionTest,
  LocalServer,
} from '@ariadne/contracts';
import {
  connectionHarness,
  isAddedConnection,
  MAX_CONNECTION_TEXT_CHARS,
} from '@ariadne/contracts';
import { forSettings } from '../ai/connection-status.ts';
import type { ToolHook } from '../mcp-hook.ts';
import type { Reply } from './reply.ts';

/**
 * Settings' live test of a connection: one short question through the same
 * path the assistant answers on, so a pass means the assistant works
 * there. It uses a little of the subscription: Claude asks its smallest
 * model, the others their own default. Antigravity CLI, which the
 * assistant doesn't use yet, only starts and opens a session.
 */

/** What a connection's live test asks: one word back, as little use as can be. */
export const TEST_PROMPT =
  'This is a connection check. Reply with the single word "Ready" and nothing else. Do not use any tools.';
/** A tool hook that refuses every call: a connection test changes nothing. */
export const refuseTools: ToolHook = () => {
  throw new Error('Tools are off during a connection test.');
};
/** Longest a live test may take; a first start of a tool can be slow. */
export const TEST_TIMEOUT_MS = 90_000;

/** Most of the answer shown; it should be one word. */
const MAX_ANSWER_CHARS = 200;

/** Claude's smallest model, by the alias Claude Code keeps current. */
const CLAUDE_TEST_MODEL = 'haiku';

/** Asks `choice` the test question. */
export interface Tester {
  test(choice: AssistantChoice): Promise<Reply>;
}

/** What a test reaches besides the assistant. */
export interface TestAccess {
  local: { server(): Promise<LocalServer> };
  /**
   * Starts Antigravity CLI and opens a session, asking nothing: the
   * assistant doesn't use it until it is checked on the real CLI (#671).
   * Answers why it failed, or undefined.
   */
  antigravity(): Promise<string | undefined>;
}

/** Tests connection `id`, timing the whole question. */
export async function testConnection(
  tester: Tester,
  access: TestAccess,
  id: ConnectionId,
  now: () => number = () => performance.now(),
): Promise<ConnectionTest> {
  const started = now();
  const result = (ok: boolean, text: string, asked = true): ConnectionTest => ({
    ok,
    asked,
    text: forSettings(text).slice(0, MAX_CONNECTION_TEXT_CHARS),
    ms: Math.max(0, Math.round(now() - started)),
  });
  if (id === 'antigravity') {
    const problem = await access.antigravity();
    return result(problem === undefined, problem ?? '', false);
  }
  const choice = await choiceFor(id, access.local);
  if (typeof choice === 'string') return result(false, choice);
  const reply = await tester.test(choice);
  if (reply.error !== undefined) return result(false, reply.error);
  const answer = reply.text.replace(/\s+/g, ' ').trim();
  if (!answer) return result(false, 'It answered with nothing.');
  return result(true, answer.slice(0, MAX_ANSWER_CHARS));
}

/** Who answers the test for `id`, or why nobody can. */
async function choiceFor(
  id: Exclude<ConnectionId, 'antigravity'>,
  local: { server(): Promise<LocalServer> },
): Promise<AssistantChoice | string> {
  if (isAddedConnection(id)) {
    const provider = connectionHarness(id);
    if (provider === 'claude')
      return { provider, model: CLAUDE_TEST_MODEL, connection: id };
    if (provider === 'codex' || provider === 'gemini')
      return { provider, connection: id };
    return 'Ariadne does not know that connection.';
  }
  switch (id) {
    case 'claude':
      return { provider: 'claude', model: CLAUDE_TEST_MODEL };
    case 'codex':
    case 'gemini':
    case 'copilot':
      return { provider: id };
    case 'local': {
      const server = await local.server();
      const model = server.models[0];
      if (model) return { provider: 'local', model };
      return server.error ?? 'The local model server has no models yet.';
    }
  }
}
