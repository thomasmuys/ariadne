import { z } from 'zod';
import { AiChoice } from './models.ts';
import { LabelColor } from './colors.ts';
import { IdentityId } from './identities.ts';

export const ProjectId = z.uuid();
export type ProjectId = z.infer<typeof ProjectId>;

export const MAX_PROJECT_DESCRIPTION = 500;
export const ProjectDescription = z
  .string()
  .trim()
  .max(MAX_PROJECT_DESCRIPTION)
  .regex(/^[^\r\n]*$/, 'Give a one-line project description');

export const ProjectName = z.string().trim().min(1).max(100);

/** Longest project or page icon, in UTF-16 units: room for joined emoji. */
export const MAX_ICON_LENGTH = 16;

/** A short mark shown before the name, usually one emoji. Empty for none. */
export const ProjectIcon = z.string().trim().max(MAX_ICON_LENGTH);

/** Most folders one project can link. */
export const MAX_PROJECT_FOLDERS = 20;

/**
 * An absolute folder path on this machine. The host checks that it is
 * absolute for its own OS; Ariadne only remembers it and never copies it.
 */
export const FolderPath = z
  .string()
  .min(1)
  .max(4096)
  .refine((path) => !path.includes('\0'), 'Path contains a NUL character');

/** A folder linked to a project. */
export const ProjectFolder = z.object({
  path: FolderPath,
  /** The folder was not there when the host last looked. */
  missing: z.boolean(),
  /**
   * Where Ariadne cloned it from (#1199): the address and the branch the
   * server named as its default. Left out for a folder linked by hand.
   */
  cloned: z
    .object({
      url: z.string().max(2_000),
      defaultBranch: z.string().max(300).nullable(),
    })
    .optional(),
});
export type ProjectFolder = z.infer<typeof ProjectFolder>;

/** A game or product: a name, an icon and the folders its work lives in. */
export const Project = z.object({
  id: ProjectId,
  name: ProjectName,
  description: ProjectDescription.optional(),
  icon: ProjectIcon,
  /**
   * The colour of its tile in the project rail, behind its icon or first
   * letter. Null for one picked from its name.
   */
  color: LabelColor.nullable(),
  /** Pinned projects come first in the rail, in their own section. */
  pinned: z.boolean(),
  /** Position in the rail, from 0. */
  position: z.number().int().nonnegative(),
  /** In the order they were linked. */
  folders: z.array(ProjectFolder),
  /**
   * The provider and model the AI panel and chat start with in this
   * project. Null for the user's own last choice.
   */
  ai: AiChoice.nullable(),
  /**
   * Who Ariadne works as here: its runs and assistant replies sign in with
   * this identity's connections. Null for the default identity.
   */
  identityId: IdentityId.nullable(),
  /**
   * Whether its Claude Code runs may go to the cloud: the user has read what
   * leaves the computer then (the prompt, the GitHub repository and the
   * run's conversation go to Anthropic) and agreed, for this project.
   */
  cloudRuns: z.boolean(),
  /** The same leave for its Codex runs, whose work goes to OpenAI. */
  codexCloudRuns: z.boolean(),
  /**
   * When it was archived: an archived project leaves the rail, the project
   * lists, Home and search, keeps its pages and tasks and its place in the
   * order, and starts no agent runs. Null while in use.
   */
  archivedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Project = z.infer<typeof Project>;

/** Whether `project` is archived. */
export const isArchived = (project: Pick<Project, 'archivedAt'>): boolean =>
  project.archivedAt !== null;

/**
 * `projects` (in order) with project `id` moved to `index` among those not
 * archived, archived ones staying in their slots, as `projects.move` does.
 * Undefined when `id` is not a project in use or the move changes nothing.
 */
export function moveAmongActive<T extends Pick<Project, 'id' | 'archivedAt'>>(
  projects: readonly T[],
  id: string,
  index: number,
): T[] | undefined {
  const active = projects.filter((project) => !isArchived(project));
  const from = active.findIndex((project) => project.id === id);
  const [moved] = from < 0 ? [] : active.splice(from, 1);
  const to = Math.min(index, active.length);
  if (!moved || to === from) return undefined;
  active.splice(to, 0, moved);
  let next = 0;
  return projects.map((project) =>
    isArchived(project) ? project : active[next++]!,
  );
}

export const ProjectMethods = {
  /** Every project, archived ones too, in rail order. */
  'projects.list': {
    params: z
      .undefined()
      .or(z.null())
      .transform(() => undefined),
    result: z.array(Project),
  },
  /** Adds a project at the end, with any folders given. */
  'projects.create': {
    params: z.object({
      name: ProjectName,
      icon: ProjectIcon.default(''),
      folders: z.array(FolderPath).max(MAX_PROJECT_FOLDERS).default([]),
    }),
    result: Project,
  },
  /**
   * Renames a project, changes its icon, colour, pin, AI model or identity,
   * or archives or restores it. Fields left out stay as they are; `ai: null`
   * clears the model, `identityId: null` goes back to the default identity
   * and `color: null` to the colour picked from its name.
   */
  'projects.update': {
    params: z.object({
      id: ProjectId,
      name: ProjectName.optional(),
      description: ProjectDescription.optional(),
      icon: ProjectIcon.optional(),
      color: LabelColor.nullable().optional(),
      pinned: z.boolean().optional(),
      ai: AiChoice.nullable().optional(),
      identityId: IdentityId.nullable().optional(),
      cloudRuns: z.boolean().optional(),
      codexCloudRuns: z.boolean().optional(),
      /** True archives it, false restores it to where it was. */
      archived: z.boolean().optional(),
    }),
    result: Project,
  },
  /**
   * Moves a project to `index` in the rail's order, counted among the
   * projects not archived (archived ones keep their places), and returns
   * them all in their new order.
   */
  'projects.move': {
    params: z.object({
      id: ProjectId,
      index: z.number().int().nonnegative(),
    }),
    result: z.array(Project),
  },
  /** Links a folder. Linking one it already has changes nothing. */
  'projects.addFolder': {
    params: z.object({ id: ProjectId, path: FolderPath }),
    result: Project,
  },
  /** Unlinks a folder. The folder itself is left alone. */
  'projects.removeFolder': {
    params: z.object({ id: ProjectId, path: FolderPath }),
    result: Project,
  },
  /**
   * Deletes a project. Its pages and tasks stay, in no project; its folders
   * are only unlinked.
   */
  'projects.delete': {
    params: z.object({ id: ProjectId }),
    result: z.object({ deleted: ProjectId }),
  },
} as const;

/** Events the host pushes about projects. */
export const ProjectEvents = [
  /** Projects were created, changed or deleted. */
  z.object({
    type: z.literal('event'),
    event: z.literal('projects.changed'),
    data: z.object({}),
  }),
] as const;
