import {
  ADVISED_INSTRUCTIONS_CHARS,
  MAX_INSTRUCTIONS_BYTES,
  type ProjectInstructions,
} from '@ariadne/contracts';
import { plural } from '../plural.ts';

/*
 * What the app says about a project's instructions: on the Workspace tile
 * and in the Instructions page's header.
 */

const KB = `${MAX_INSTRUCTIONS_BYTES / 1024} KB`;

/** What the Instructions tile says, and whether it warns. */
export interface InstructionsTile {
  status: string;
  /** There is no page yet: the tile offers to write one. */
  empty: boolean;
  /** Longer than advised, or cut. */
  warn: boolean;
}

export function instructionsTile(
  state: ProjectInstructions | undefined,
  /** Why they couldn't be read, when they couldn't. */
  failed?: string,
): InstructionsTile {
  if (failed !== undefined && !state)
    return {
      status: `Couldn’t check the instructions: ${failed}`,
      empty: false,
      warn: true,
    };
  if (!state) return { status: 'Checking…', empty: false, warn: false };
  if (state.pageId === null)
    return {
      status: 'Write how work is done here, for every chat and run',
      empty: true,
      warn: false,
    };
  if (state.fileOnly)
    return {
      status: 'Not sent: the repository’s file is used instead',
      empty: false,
      warn: false,
    };
  if (!state.followed)
    return {
      status: 'Not written yet: chats and runs get nothing',
      empty: false,
      warn: false,
    };
  const size = plural(state.chars, 'character');
  switch (state.level) {
    case 'ok':
      return {
        status: `${size}, followed in every chat and run`,
        empty: false,
        warn: false,
      };
    case 'long':
      return {
        status: `${size}: longer than advised`,
        empty: false,
        warn: true,
      };
    case 'cut':
      return {
        status: `Too long: chats and runs get the first ${KB}`,
        empty: false,
        warn: true,
      };
  }
}

/**
 * The Instructions page's header note: who follows it and how long it is,
 * with what to do past the advised size.
 */
export function sizeNote(state: ProjectInstructions): string {
  const who = 'Followed in every chat and run in this project';
  if (state.fileOnly)
    return 'Not sent to chats and runs: the project uses the repository’s AGENTS.md instead (Settings › Projects)';
  if (!state.followed) return `${who}, once you write under the headings`;
  const size = plural(state.chars, 'character');
  switch (state.level) {
    case 'ok':
      return `${who} · ${size}`;
    case 'long':
      return `${who} · ${size}, past the advised ${ADVISED_INSTRUCTIONS_CHARS.toLocaleString('en')}: shorter instructions are followed better`;
    case 'cut':
      return `${who} · ${size}: chats and runs get only the first ${KB}`;
  }
}
