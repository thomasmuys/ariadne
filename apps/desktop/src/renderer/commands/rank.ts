import type { Command } from './registry.ts';

/** How good a match is: the title starts with the text, or words do. */
export type CommandMatch = 'title' | 'words';

const wordsOf = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u);

/**
 * How `command` matches `query`: `title` when its title starts with what was
 * typed, `words` when every typed word starts a word of its title or
 * keywords, undefined when it does not match. Empty text matches every
 * command.
 */
export function matchCommand(
  query: string,
  command: Command,
): CommandMatch | undefined {
  const typed = wordsOf(query).filter(Boolean);
  const title = wordsOf(command.title).filter(Boolean);
  if (typed.length === 0) return 'title';
  if (title.join(' ').startsWith(typed.join(' '))) return 'title';
  const words = [...title, ...(command.keywords ?? []).flatMap(wordsOf)];
  return typed.every((word) => words.some((w) => w.startsWith(word)))
    ? 'words'
    : undefined;
}

/** A command that matched, and how well. */
export interface RankedCommand {
  command: Command;
  match: CommandMatch;
}

/**
 * The commands that match `query`: those whose title starts with it first,
 * each group in the order of their titles.
 */
export function rankCommands(
  query: string,
  commands: readonly Command[],
): RankedCommand[] {
  return commands
    .map((command) => ({ command, match: matchCommand(query, command) }))
    .filter((found): found is RankedCommand => found.match !== undefined)
    .sort(
      (a, b) =>
        Number(a.match === 'words') - Number(b.match === 'words') ||
        a.command.title.localeCompare(b.command.title),
    );
}
