import { z } from 'zod';
import { MAX_TOLD_FILES } from './agent-told.ts';
import { ProjectInstructions } from './project-instructions.ts';
import { FolderPath, MAX_PROJECT_FOLDERS, ProjectId } from './projects.ts';

/*
 * A repository's own instruction files (AGENTS.md, CLAUDE.md) as chats
 * follow them, and the project's instructions saved into the repository
 * (epic #896, part #1074). Agent runs read their files on their own; chats
 * get them from Ariadne once the user said to follow the repository.
 */

/** Most of every repository's instruction files a chat gets, in UTF-8 bytes. */
export const MAX_REPOSITORY_INSTRUCTIONS_BYTES = 32 * 1024;

/** Most characters of a repository's files shown before asking to follow it. */
export const MAX_REPOSITORY_PREVIEW_CHARS = 800;

/** The file the project's instructions are saved into. */
export const AGENTS_FILE = 'AGENTS.md';

/**
 * Whether chats follow a repository's instruction files: `ask` until the
 * user answered (they are not followed meanwhile), `yes` or `no`.
 */
export const RepositoryFollow = z.enum(['ask', 'yes', 'no']);
export type RepositoryFollow = z.infer<typeof RepositoryFollow>;

/** A repository of a project's linked folders, with its instruction files. */
export const RepositoryInstructions = z.object({
  /** Its top folder, or the linked folder when it is in no repository. */
  root: FolderPath,
  /** The top folder's name, as chats and the app name the repository. */
  name: z.string().max(300),
  /**
   * The instruction files chats get from it, imports included, as paths
   * from `root` (`/`-separated), in the order they are sent.
   */
  files: z.array(z.string().max(1000)).max(MAX_TOLD_FILES),
  /** Characters in those files together. */
  chars: z.number().int().nonnegative(),
  /** Their first lines, shown when asking whether to follow them. */
  preview: z.string().max(MAX_REPOSITORY_PREVIEW_CHARS),
  follow: RepositoryFollow,
});
export type RepositoryInstructions = z.infer<typeof RepositoryInstructions>;

/** A project's repositories and what chats get from each. */
export const ProjectRepositoryInstructions = z.object({
  projectId: ProjectId,
  /** One per repository the linked folders that are there belong to. */
  repositories: z.array(RepositoryInstructions).max(MAX_PROJECT_FOLDERS),
});
export type ProjectRepositoryInstructions = z.infer<
  typeof ProjectRepositoryInstructions
>;

/**
 * What saving the project's instructions into a repository's `AGENTS.md`
 * does: `create` the file, `add` them under a heading at its end, or
 * `replace` what an earlier save added.
 */
export const InstructionsFileSave = z.object({
  /** The file's full path. */
  path: FolderPath,
  how: z.enum(['create', 'add', 'replace']),
});
export type InstructionsFileSave = z.infer<typeof InstructionsFileSave>;

const RepositoryParams = z.object({ projectId: ProjectId, root: FolderPath });

export const RepositoryInstructionsMethods = {
  /** The project's repositories, their instruction files and whether chats follow them. */
  'projects.repositoryInstructions': {
    params: z.object({ projectId: ProjectId }),
    result: ProjectRepositoryInstructions,
  },
  /**
   * Sets whether chats in the project follow the repository at `root`;
   * null forgets the answer, so project home asks again.
   */
  'projects.followRepository': {
    params: RepositoryParams.extend({ follow: z.boolean().nullable() }),
    result: ProjectRepositoryInstructions,
  },
  /**
   * Stops sending the project's Instructions page to chats and runs, when
   * the repository's file holds them (`fileOnly`), or sends it again.
   */
  'projects.useRepositoryFileOnly': {
    params: z.object({ projectId: ProjectId, fileOnly: z.boolean() }),
    result: ProjectInstructions,
  },
  /** What saving the instructions into the repository at `root` would do. */
  'projects.instructionsFile': {
    params: RepositoryParams,
    result: InstructionsFileSave,
  },
  /**
   * Writes the project's instructions into the repository's `AGENTS.md`,
   * leaving the change uncommitted for the user to review.
   */
  'projects.saveInstructionsFile': {
    params: RepositoryParams,
    result: InstructionsFileSave,
  },
  /**
   * Puts the repository's `AGENTS.md` back as it was before the last save,
   * unless it changed since.
   */
  'projects.undoInstructionsFile': {
    params: RepositoryParams,
    result: z.object({ path: FolderPath }),
  },
} as const;

/** Events the host pushes about repository instructions. */
export const RepositoryInstructionsEvents = [
  /**
   * Whether a project's chats follow a repository changed, or its
   * `AGENTS.md` was saved: every window looks again.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('projects.repositoryInstructions'),
    data: ProjectRepositoryInstructions,
  }),
] as const;
