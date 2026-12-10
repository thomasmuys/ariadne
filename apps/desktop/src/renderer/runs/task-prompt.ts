import { MAX_RUN_PROMPT_CHARS } from '@ariadne/contracts';

/**
 * The prompt a run started from a task begins with: the task's key and
 * title, then its description as Markdown, cut to the longest prompt.
 */
export function taskPrompt(
  task: { key: string; title: string },
  description = '',
): string {
  const head = `Work on task ${task.key}: ${task.title.trim() || 'Untitled'}`;
  const body = description.trim();
  return (body ? `${head}\n\n${body}` : head).slice(0, MAX_RUN_PROMPT_CHARS);
}
