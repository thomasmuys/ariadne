import { z } from 'zod';
import { Page, PageId, YjsUpdate } from './pages.ts';
import { ProjectId } from './projects.ts';

/*
 * A project's memory: what has been learned about the project, on an
 * ordinary page, "Memory", that every chat and agent run in the project
 * keeps in mind beside the user's own Memory page (epic #896, #1075).
 */

/** The project's Memory page's title when the host makes it. */
export const PROJECT_MEMORY_TITLE = 'Memory';

/**
 * Most of a project's Memory page a chat or run gets, in characters, as
 * for the user's own Memory page: past it only the start goes.
 */
export const MAX_PROJECT_MEMORY_CHARS = 8_000;

/** Longest text **Remember in project** saves at once, in characters. */
export const MAX_REMEMBER_CHARS = 2_000;

/**
 * Where a fact is remembered: on the project's Memory page, for its chats
 * and runs only, or on the user's own, for every chat.
 */
export const MemoryScope = z.enum(['project', 'everywhere']);
export type MemoryScope = z.infer<typeof MemoryScope>;

/** A project's memory as the app shows it. */
export const ProjectMemory = z.object({
  projectId: ProjectId,
  /** Its Memory page, unless it has none or it is in the trash. */
  pageId: PageId.nullable(),
  /** Characters of Markdown chats and runs get, before any cut. */
  chars: z.number().int().nonnegative(),
  /** Lines with something on them, as the Memory tile counts. */
  lines: z.number().int().nonnegative(),
  /** Past `MAX_PROJECT_MEMORY_CHARS`: chats and runs get only the start. */
  cut: z.boolean(),
  /** Chats and runs in the project also get the user's own Memory page. */
  usePersonal: z.boolean(),
  /** Notes agents saved since the user last opened the page (#1076). */
  newNotes: z.number().int().nonnegative(),
});
export type ProjectMemory = z.infer<typeof ProjectMemory>;

export const ProjectMemoryMethods = {
  /** A project's Memory page and size, and whether it uses the user's own. */
  'projects.memory': {
    params: z.object({ projectId: ProjectId }),
    result: ProjectMemory,
  },
  /** The project's Memory page, made first if there is none (or it is in the trash). */
  'projects.openMemory': {
    params: z.object({ projectId: ProjectId }),
    result: Page,
  },
  /** **Use my Memory in this project**: whether its chats and runs get the user's own Memory page. */
  'projects.useMyMemory': {
    params: z.object({ projectId: ProjectId, use: z.boolean() }),
    result: ProjectMemory,
  },
  /**
   * Adds `text` (text the user selected in a run or a chat) to the end of
   * the project's Memory page as a list item, making the page first if
   * need be. Answers with the update that takes it out again, for Undo.
   */
  'projects.remember': {
    params: z.object({
      projectId: ProjectId,
      text: z.string().min(1).max(MAX_REMEMBER_CHARS),
    }),
    result: z.object({
      memory: ProjectMemory,
      pageId: PageId,
      undo: YjsUpdate,
    }),
  },
} as const;

/** Events the host pushes about project memory. */
export const ProjectMemoryEvents = [
  /**
   * A project's memory changed: written to, made, trashed or restored, or
   * **Use my Memory in this project** switched. Every client hears it.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('projects.memory'),
    data: ProjectMemory,
  }),
] as const;
