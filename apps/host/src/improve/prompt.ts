import { MAX_RUN_PROMPT_CHARS } from '@ariadne/contracts';

/** Longest task title made from an idea. */
const MAX_TITLE_CHARS = 120;

/** An idea's first line, as its task's title. */
export function taskTitle(idea: string): string {
  const line =
    idea
      .split(/\r?\n|\r|\u2028|\u2029/)
      .map((l) => l.trim())
      .find(Boolean) ?? 'Improve Ariadne';
  return line.length > MAX_TITLE_CHARS
    ? `${line.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…`
    : line;
}

/**
 * What a run that improves Ariadne is told: the idea first (its first line
 * names the run and its branch), then how to work in Ariadne's repository.
 * The review opens the pull request from the run's summary, so the summary
 * is written for that.
 */
export function improvePrompt(idea: string, taskKey: string): string {
  const instructions = [
    `This is a change to Ariadne itself (task ${taskKey}), in a copy of its source on a branch of its own.`,
    'Read AGENTS.md first and follow it: read the docs it names, keep to docs/design.md and docs/engineering.md, add tests next to the code, and run `pnpm check` until it passes.',
    'Do not push and do not open a pull request: when you stop, Ariadne shows your changes for review and opens the pull request from there.',
    'End with a short summary of what changed, then a `## Try it` section with short steps to see it in the app. It becomes the pull request’s description.',
  ].join('\n\n');
  const room = MAX_RUN_PROMPT_CHARS - instructions.length - 2;
  return `${idea.trim().slice(0, room)}\n\n${instructions}`;
}
