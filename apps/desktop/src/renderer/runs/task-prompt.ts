import { MAX_RUN_PROMPT_CHARS, type Task } from '@ariadne/contracts';
import type { RunsTarget } from './runs-view.ts';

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

/**
 * The new run form filled in for a task: its prompt the task's title at
 * once, and with the description once `describe` brings it. Undefined for a
 * task in no project, since runs work in a project's folder.
 */
export function taskRunTarget(
  task: Task,
  describe: () => Promise<{ markdown: string }>,
): RunsTarget | undefined {
  if (!task.projectId) return undefined;
  const fullPrompt = describe()
    .then(({ markdown }) => taskPrompt(task, markdown))
    // The short prompt stays; the user can add to it.
    .catch(() => undefined);
  return {
    start: {
      projectId: task.projectId,
      task: {
        id: task.id,
        key: task.key,
        title: task.title,
        projectId: task.projectId,
      },
      prompt: taskPrompt(task),
      fullPrompt,
    },
  };
}
