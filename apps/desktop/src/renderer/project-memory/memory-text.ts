import {
  MAX_PROJECT_MEMORY_CHARS,
  type ProjectMemory,
} from '@ariadne/contracts';
import { plural } from '../plural.ts';

/*
 * What the app says about a project's memory: on the Workspace tile and in
 * the Memory page's header.
 */

const LIMIT = MAX_PROJECT_MEMORY_CHARS.toLocaleString('en');

/** What the Memory tile says, and whether it warns. */
export interface MemoryTile {
  status: string;
  /** There is no page yet: the tile offers to start one. */
  empty: boolean;
  /** Longer than chats and runs get. */
  warn: boolean;
  /** How many notes agents saved since the user last looked, in words. */
  news?: string | undefined;
  /** Long enough to offer **Tidy memory**. */
  tidy?: boolean;
}

/** `3 new notes from agents`, or undefined for none. */
function newsOf(state: ProjectMemory): string | undefined {
  if (state.newNotes === 0) return undefined;
  return `${plural(state.newNotes, 'new note')} from agents`;
}

export function memoryTile(
  state: ProjectMemory | undefined,
  /** Why it couldn't be read, when it couldn't. */
  failed?: string,
): MemoryTile {
  if (failed !== undefined && !state)
    return {
      status: `Couldn’t check the memory: ${failed}`,
      empty: false,
      warn: true,
    };
  if (!state) return { status: 'Checking…', empty: false, warn: false };
  if (state.pageId === null)
    return {
      status: 'Keep what you and agents learn about the project',
      empty: true,
      warn: false,
    };
  if (state.lines === 0)
    return {
      status: 'Nothing yet: add notes, or Remember in project',
      empty: false,
      warn: false,
    };
  const news = newsOf(state);
  if (state.cut)
    return {
      status: `${plural(state.lines, 'line')}: chats and runs get the first ${LIMIT} characters`,
      empty: false,
      warn: true,
      news,
      tidy: true,
    };
  return {
    status: `${plural(state.lines, 'line')}, kept in mind in every chat and run`,
    empty: false,
    warn: false,
    news,
  };
}

/** The Memory page's header note: who keeps it in mind, and how much there is. */
export function memoryNote(state: ProjectMemory): string {
  const who = 'Kept in mind in every chat and run in this project';
  if (state.lines === 0) return `${who}, once you add to it`;
  const size = plural(state.lines, 'line');
  return state.cut
    ? `${who} · ${size}: chats and runs get only the first ${LIMIT} characters`
    : `${who} · ${size}`;
}
