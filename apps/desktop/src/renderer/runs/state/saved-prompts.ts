import {
  MAX_PROMPT_NAME_CHARS,
  type Project,
  type SavedPrompt,
} from '@ariadne/contracts';
import type { MenuChoice } from '../../menu-button.ts';

/** An entry in the Prompts menu: a prompt to fill in, or Edit prompts. */
export interface PromptChoice extends MenuChoice {
  prompt?: SavedPrompt;
}

/** Whether `prompt` is offered in `projectId` (none chosen: only shared ones). */
const offeredIn = (prompt: SavedPrompt, projectId: string | undefined) =>
  prompt.projectId === null || prompt.projectId === projectId;

/** Whether the Prompts menu has a prompt to offer in `projectId`. */
export function anyPromptFor(
  prompts: readonly SavedPrompt[],
  projectId: string | undefined,
): boolean {
  return prompts.some((prompt) => offeredIn(prompt, projectId));
}

/**
 * What the Prompts menu offers in a project: its own prompts, then those
 * for every project, each by name (the host lists them so), then Edit
 * prompts when any prompt is kept at all.
 */
export function promptChoices(
  prompts: readonly SavedPrompt[],
  projectId: string | undefined,
): PromptChoice[] {
  const own = prompts.filter(
    (prompt) => projectId !== undefined && prompt.projectId === projectId,
  );
  const shared = prompts.filter((prompt) => prompt.projectId === null);
  const entries = (list: SavedPrompt[], group: string): PromptChoice[] =>
    list.map((prompt, index) => ({
      label: prompt.name,
      prompt,
      ...(index === 0 ? { group } : {}),
    }));
  const choices = [
    ...entries(own, 'This project'),
    ...entries(shared, 'All projects'),
  ];
  if (prompts.length === 0) return choices;
  return [
    ...choices,
    { label: 'Edit prompts…', ...(choices.length ? { separator: true } : {}) },
  ];
}

/** A name to start from: the prompt's first line, shortened at a word. */
export function suggestedName(text: string): string {
  const line =
    text
      .split(/\r?\n|\r|\u2028|\u2029/)
      .find((l) => l.trim())
      ?.replace(/\s+/g, ' ')
      .trim() ?? '';
  const max = Math.min(MAX_PROMPT_NAME_CHARS, 60);
  if (line.length <= max) return line;
  const cut = line.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Saved prompts grouped for Edit prompts: shared first, then by project. */
export function promptGroups(
  prompts: readonly SavedPrompt[],
  projects: readonly Project[],
): { name: string; prompts: SavedPrompt[] }[] {
  const groups = [
    {
      name: 'All projects',
      prompts: prompts.filter((p) => p.projectId === null),
    },
    ...projects.map((project) => ({
      name: project.name,
      prompts: prompts.filter((p) => p.projectId === project.id),
    })),
  ];
  return groups.filter((group) => group.prompts.length > 0);
}
