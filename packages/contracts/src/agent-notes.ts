import { z } from 'zod';
import { MAX_MEMORY_FACT_CHARS } from './memory.ts';
import { ProjectMemory } from './project-memory.ts';
import { ProjectId } from './projects.ts';
import { AgentNoteId, RunId } from './runs.ts';

/*
 * Notes from agents (#1076, epic #896): what an agent in a run learned
 * about a project and saved with `remember`. Each goes at once under
 * **From agents** on the project's Memory page, with the date and a link
 * to its run; the run shows it with Undo and Edit, and the Memory tile
 * counts the ones the user hasn't seen.
 */

/** The heading on a Memory page that agents' notes go under. */
export const FROM_AGENTS_HEADING = 'From agents';

/** Most notes one run may save, so a looping agent can't flood the page. */
export const MAX_NOTES_PER_RUN = 10;

/** Longest note, in characters: as long as a fact a chat suggests. */
export const MAX_NOTE_CHARS = MAX_MEMORY_FACT_CHARS;

/**
 * A note an agent saved, and where it stands: `kept` on the page,
 * `removed` (Undo, or the line is gone from the page).
 */
export const AgentNote = z.object({
  id: AgentNoteId,
  projectId: ProjectId,
  /** The run that saved it; null for the user's own agents outside a run. */
  runId: RunId.nullable(),
  /** The note as it reads now, after any Edit. */
  text: z.string().max(MAX_NOTE_CHARS),
  state: z.enum(['kept', 'removed']),
  createdAt: z.iso.datetime(),
});
export type AgentNote = z.infer<typeof AgentNote>;

const NoteText = z.string().trim().min(1).max(MAX_NOTE_CHARS);

export const AgentNoteMethods = {
  /** The notes a run saved, oldest first, for its timeline. */
  'projects.runNotes': {
    params: z.object({ runId: RunId }),
    result: z.array(AgentNote),
  },
  /** Undo of a note: takes its line off the Memory page. */
  'projects.removeNote': {
    params: z.object({ id: AgentNoteId }),
    result: AgentNote,
  },
  /** Edit of a note: rewrites its line on the Memory page. */
  'projects.editNote': {
    params: z.object({ id: AgentNoteId, text: NoteText }),
    result: AgentNote,
  },
  /**
   * The user saw the project's Memory page: its notes from agents are no
   * longer new.
   */
  'projects.memorySeen': {
    params: z.object({ projectId: ProjectId }),
    result: ProjectMemory,
  },
} as const;

export const AgentNoteEvents = [
  /** A note was saved, removed or edited. Every client hears it. */
  z.object({
    type: z.literal('event'),
    event: z.literal('projects.note'),
    data: AgentNote,
  }),
] as const;
