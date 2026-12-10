import { AssistantChoice } from '@ariadne/contracts';
import { choiceValue } from '../../project-ai.ts';

/**
 * Who answers, as one value of the assistant's model select: empty for
 * Claude Code's default, `claude:<model>` for a Claude model on the user's
 * sign-in, and `<provider>:<model>` for a provider from Settings > Assistant and keys.
 */
export function assistantValue(choice: AssistantChoice | undefined): string {
  if (!choice) return '';
  if (choice.provider === 'claude')
    return choice.model ? `claude:${choice.model}` : '';
  return choiceValue(choice);
}

/** The choice a select value stands for; undefined for Claude Code's default or a bad value. */
export function assistantChoiceFrom(
  value: string,
): AssistantChoice | undefined {
  const colon = value.indexOf(':');
  if (colon < 0) return undefined;
  const parsed = AssistantChoice.safeParse({
    provider: value.slice(0, colon),
    model: value.slice(colon + 1),
  });
  return parsed.success ? parsed.data : undefined;
}
