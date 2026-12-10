import type {
  AssistantChoice,
  ConnectionId,
  ConnectionTest,
  LocalServer,
} from '@ariadne/contracts';
import { MAX_CONNECTION_TEXT_CHARS } from '@ariadne/contracts';
import { forSettings } from '../ai/connection-status.ts';
import type { Reply } from './reply.ts';

/**
 * Settings' live test of a connection: one short question through the same
 * path the assistant answers on, so a pass means the assistant works
 * there. It uses a little of the subscription: Claude asks its smallest
 * model, the others their own default.
 */

/** Most of the answer shown; it should be one word. */
const MAX_ANSWER_CHARS = 200;

/** Claude's smallest model, by the alias Claude Code keeps current. */
const CLAUDE_TEST_MODEL = 'haiku';

/** Asks `choice` the test question. */
export interface Tester {
  test(choice: AssistantChoice): Promise<Reply>;
}

/** Tests connection `id`, timing the whole question. */
export async function testConnection(
  tester: Tester,
  local: { server(): Promise<LocalServer> },
  id: ConnectionId,
  now: () => number = () => performance.now(),
): Promise<ConnectionTest> {
  const started = now();
  const result = (ok: boolean, text: string): ConnectionTest => ({
    ok,
    text: text.slice(0, MAX_CONNECTION_TEXT_CHARS),
    ms: Math.max(0, Math.round(now() - started)),
  });
  const choice = await choiceFor(id, local);
  if (typeof choice === 'string') return result(false, choice);
  const reply = await tester.test(choice);
  if (reply.error !== undefined) return result(false, forSettings(reply.error));
  const answer = reply.text.replace(/\s+/g, ' ').trim();
  if (!answer) return result(false, 'It answered with nothing.');
  return result(true, answer.slice(0, MAX_ANSWER_CHARS));
}

/** Who answers the test for `id`, or why nobody can. */
async function choiceFor(
  id: ConnectionId,
  local: { server(): Promise<LocalServer> },
): Promise<AssistantChoice | string> {
  switch (id) {
    case 'claude':
      return { provider: 'claude', model: CLAUDE_TEST_MODEL };
    case 'codex':
    case 'gemini':
    case 'antigravity':
      return { provider: id };
    case 'local': {
      const server = await local.server();
      const model = server.models[0];
      if (model) return { provider: 'local', model };
      return server.error ?? 'The local model server has no models yet.';
    }
  }
}
