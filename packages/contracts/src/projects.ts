import { z } from 'zod';
import { AiChoice } from './models.ts';

export const ProjectId = z.uuid();
export type ProjectId = z.infer<typeof ProjectId>;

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
});
export type ProjectFolder = z.infer<typeof ProjectFolder>;

/** A game or product: a name, an icon and the folders its work lives in. */
export const Project = z.object({
  id: ProjectId,
  name: ProjectName,
  icon: ProjectIcon,
  /** Position in the switcher, from 0. */
  position: z.number().int().nonnegative(),
  /** In the order they were linked. */
  folders: z.array(ProjectFolder),
  /**
   * The provider and model the AI panel and chat start with in this
   * project. Null for the user's own last choice.
   */
  ai: AiChoice.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Project = z.infer<typeof Project>;

export const ProjectMethods = {
  /** Every project, in switcher order. */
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
   * Renames a project, changes its icon or its AI model. Fields left out
   * stay as they are; `ai: null` clears the model.
   */
  'projects.update': {
    params: z.object({
      id: ProjectId,
      name: ProjectName.optional(),
      icon: ProjectIcon.optional(),
      ai: AiChoice.nullable().optional(),
    }),
    result: Project,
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
