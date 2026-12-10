import { AssistantChoice } from '@ariadne/contracts';
import { choiceValue } from '../../project-ai.ts';

/**
 * Who answers, as one value of the assistant's model select: empty for
 * Claude Code's default, `claude:<model>` for a Claude model on the user's
 * sign-in, `codex:` for Codex's default and `codex:<model>` for one of its
 * models on the user's ChatGPT sign-in, and `local:<model>` for a model on
 * the local server.
 */
export function assistantValue(choice: AssistantChoice | undefined): string {
  if (!choice) return '';
  if (choice.provider === 'claude')
    return choice.model ? `claude:${choice.model}` : '';
  if (choice.provider === 'codex') return `codex:${choice.model ?? ''}`;
  return choiceValue(choice);
}

/** The choice a select value stands for; undefined for Claude Code's default or a bad value. */
export function assistantChoiceFrom(
  value: string,
): AssistantChoice | undefined {
  const colon = value.indexOf(':');
  if (colon < 0) return undefined;
  const provider = value.slice(0, colon);
  const model = value.slice(colon + 1);
  const parsed = AssistantChoice.safeParse(
    provider === 'codex' && !model ? { provider } : { provider, model },
  );
  return parsed.success ? parsed.data : undefined;
}
