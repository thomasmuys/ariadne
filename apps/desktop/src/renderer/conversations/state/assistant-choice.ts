import {
  AssistantChoice,
  connectionHarness,
  isAddedConnection,
} from '@ariadne/contracts';
import { choiceValue } from '../../project-ai.ts';

/**
 * Who answers, as one value of the assistant's model select: empty for
 * Claude Code's default, `claude:<model>` for a Claude model on the user's
 * sign-in, `codex:` for Codex's default and `codex:<model>` for one of its
 * models on the user's ChatGPT sign-in, `gemini:` for Gemini CLI's own
 * default and `gemini:<model>` for one of the models it lists on the
 * user's Google sign-in, `antigravity:` for its own default, `copilot:` for
 * Copilot CLI's own default and `copilot:<model>` for one of the models it
 * lists on their GitHub Copilot sign-in, and
 * `local:<model>` for a model on the local server. On a connection the
 * user added, its id stands in for the tool's: `claude-0a1b2c3d:` for
 * Claude Code's default there, `claude-0a1b2c3d:<model>` for a model.
 */
export function assistantValue(choice: AssistantChoice | undefined): string {
  if (!choice) return '';
  if ('connection' in choice && choice.connection)
    return `${choice.connection}:${'model' in choice ? (choice.model ?? '') : ''}`;
  if (choice.provider === 'claude')
    return choice.model ? `claude:${choice.model}` : '';
  if (
    choice.provider === 'codex' ||
    choice.provider === 'gemini' ||
    choice.provider === 'copilot'
  )
    return `${choice.provider}:${choice.model ?? ''}`;
  if (choice.provider === 'antigravity') return 'antigravity:';
  return choiceValue(choice);
}

/** Providers whose value may name no model: each tool's own default. */
const NO_MODEL = new Set(['codex', 'gemini', 'antigravity', 'copilot']);

/** The choice a select value stands for; undefined for Claude Code's default or a bad value. */
export function assistantChoiceFrom(
  value: string,
): AssistantChoice | undefined {
  const colon = value.indexOf(':');
  if (colon < 0) return undefined;
  const route = value.slice(0, colon);
  const model = value.slice(colon + 1);
  if (isAddedConnection(route)) {
    const parsed = AssistantChoice.safeParse({
      provider: connectionHarness(route),
      connection: route,
      ...(model ? { model } : {}),
    });
    return parsed.success ? parsed.data : undefined;
  }
  const parsed = AssistantChoice.safeParse(
    !model && NO_MODEL.has(route)
      ? { provider: route }
      : { provider: route, model },
  );
  return parsed.success ? parsed.data : undefined;
}
