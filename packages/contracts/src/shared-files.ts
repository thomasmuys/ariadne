import { z } from 'zod';
import { AttachedFileType } from './conversation-attachments.ts';
import { FileId, MAX_FILE_BYTES } from './files.ts';
import { FolderEntry } from './project-files.ts';
import { SharedFolderState } from './project-shared-folder.ts';
import { FolderPath, ProjectId } from './projects.ts';

/*
 * The files in a project's shared folder (#1182), listed and handled on the
 * project's home: open, show in the folder, add from the computer or the
 * clipboard, new folder, rename, and delete to the system trash with Undo.
 * The host answers only for paths inside the project's shared folder.
 */

/** Most files and folders one drop or paste adds. */
export const MAX_ADDED_FILES = 100;
/** Most files and folders one Delete takes. */
export const MAX_DELETED_FILES = 500;
/** Most text an agent or the chat writes into one new shared file. */
export const MAX_SHARED_TEXT_CHARS = 200_000;
/** Longest name a file or folder can be given. */
export const MAX_SHARED_NAME = 255;
const MAX_PICTURE_BASE64 = Math.ceil(MAX_FILE_BYTES / 3) * 4;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** Names Windows keeps for devices, with or without an extension. */
const DEVICE_NAME = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

/**
 * Why `name` can't be a file or folder's name on every system, in words
 * for the user, or undefined when it can.
 */
export function sharedNameProblem(name: string): string | undefined {
  if (name.trim() === '') return 'Type a name.';
  if (name.length > MAX_SHARED_NAME)
    return `A name can be at most ${MAX_SHARED_NAME} characters.`;
  if (name === '.' || name === '..') return 'Choose another name.';
  // eslint-disable-next-line no-control-regex -- control characters are what it refuses
  if (/[<>:"/\\|?*\u0000-\u001f\u007f]/.test(name))
    return 'A name can’t hold < > : " / \\ | ? or *.';
  if (/[. ]$/.test(name)) return 'A name can’t end with a dot or a space.';
  if (DEVICE_NAME.test(name)) return 'Windows keeps that name. Choose another.';
  return undefined;
}

/** A name every system takes, for a file or folder in a shared folder. */
export const SharedName = z
  .string()
  .max(MAX_SHARED_NAME)
  .superRefine((name, context) => {
    const problem = sharedNameProblem(name);
    if (problem !== undefined)
      context.addIssue({ code: 'custom', message: problem });
  });

/** A file or folder in a shared folder. */
export const SharedEntry = FolderEntry.omit({ leftOut: true }).extend({
  /** Bytes, for a file. */
  size: z.number().int().nonnegative().optional(),
  /** When it came into the folder (made, copied or moved in), as ISO time. */
  addedAt: z.string(),
  /** It came in since the user last opened the list. */
  new: z.boolean(),
});
export type SharedEntry = z.infer<typeof SharedEntry>;

/** One folder of a shared folder, as the list shows it. */
export const SharedListing = z.object({
  projectId: ProjectId,
  /** The shared folder itself. */
  root: FolderPath,
  /** The folder listed: the shared folder or one inside it. */
  path: FolderPath,
  /** Folders first, then files, each by name. */
  entries: z.array(SharedEntry),
  /** The folder held more than `MAX_FOLDER_ENTRIES`. */
  truncated: z.boolean(),
});
export type SharedListing = z.infer<typeof SharedListing>;

const InShared = z.object({ projectId: ProjectId, path: FolderPath });

export const SharedFileMethods = {
  /**
   * What is in a folder of the project's shared folder (the shared folder
   * itself when `path` is left out). Files deleted with Undo still to come
   * are left out.
   */
  'sharedFiles.list': {
    params: z.object({ projectId: ProjectId, path: FolderPath.optional() }),
    result: SharedListing,
  },
  /**
   * The user opened the list: files from now on count as new. Every window
   * hears the shared folder's state with no new files.
   */
  'sharedFiles.seen': {
    params: z.object({ projectId: ProjectId }),
    result: z.object({}),
  },
  /**
   * Whether this window wants `sharedFiles.changed` for the project: it
   * shows its list. The host watches the folder while any window does.
   */
  'sharedFiles.watch': {
    params: z.object({ projectId: ProjectId, on: z.boolean() }),
    result: z.object({}),
  },
  /** **New folder** in `parent`; a taken name gets ` 2`, ` 3`… */
  'sharedFiles.newFolder': {
    params: z.object({
      projectId: ProjectId,
      parent: FolderPath,
      name: SharedName,
    }),
    result: z.object({ path: FolderPath }),
  },
  /** **Rename**; refused when the name is taken. */
  'sharedFiles.rename': {
    params: InShared.extend({ name: SharedName }),
    result: z.object({ path: FolderPath }),
  },
  /**
   * Copies files and folders from the computer (dropped or pasted) into
   * `folder`. Taken names get ` 2`, ` 3`… The answer comes once the copies
   * have started; each folder of the shared folder hears
   * `sharedFiles.changed` as they land, with the error if one fails.
   */
  'sharedFiles.copyIn': {
    params: z.object({
      projectId: ProjectId,
      folder: FolderPath,
      paths: z.array(FolderPath).min(1).max(MAX_ADDED_FILES),
    }),
    result: z.object({ paths: z.array(FolderPath) }),
  },
  /** Saves a pasted picture as `name` (or `name 2`…) in `folder`. */
  'sharedFiles.savePicture': {
    params: z.object({
      projectId: ProjectId,
      folder: FolderPath,
      name: SharedName,
      data: z.string().min(1).max(MAX_PICTURE_BASE64).regex(BASE64),
    }),
    result: z.object({ path: FolderPath }),
  },
  /**
   * **Delete**: hides the files and folders at once and gives a token. Main
   * moves them to the system trash with `sharedFiles.takeDeleted` once
   * Undo is over; until then `sharedFiles.undoDelete` brings them back.
   * Left untaken, they come back on their own after a few minutes.
   */
  'sharedFiles.delete': {
    params: z.object({
      projectId: ProjectId,
      paths: z.array(FolderPath).min(1).max(MAX_DELETED_FILES),
    }),
    result: z.object({ token: z.uuid() }),
  },
  /** **Undo** a Delete whose files are not in the trash yet. */
  'sharedFiles.undoDelete': {
    params: z.object({ token: z.uuid() }),
    result: z.object({}),
  },
  /**
   * The paths a Delete hid, for main to move to the system trash; the
   * delete can't be undone after. None for a token undone or taken.
   */
  'sharedFiles.takeDeleted': {
    params: z.object({ token: z.uuid() }),
    result: z.object({ paths: z.array(FolderPath) }),
  },
  /**
   * The trash refused some of a Delete's files (a network drive with no
   * trash): they show again.
   */
  'sharedFiles.trashFailed': {
    params: z.object({ paths: z.array(FolderPath).max(MAX_DELETED_FILES) }),
    result: z.object({}),
  },
  /**
   * Stores a shared file to go with a question, as an attached file is
   * (`@` in a chat): a picture, a PDF or a text file, refused in words for
   * the user when it is too large or can't be read. The question keeps the
   * file as it was then.
   */
  'sharedFiles.attach': {
    params: InShared,
    result: z.object({
      id: FileId,
      name: z.string(),
      type: AttachedFileType,
      size: z.number().int().nonnegative(),
    }),
  },
  /** **Search inside shared files**, on by default. */
  'sharedFiles.setSearch': {
    params: z.object({ projectId: ProjectId, on: z.boolean() }),
    result: SharedFolderState,
  },
} as const;

/** Events the host pushes about shared files. */
export const SharedFileEvents = [
  /**
   * Something in the project's shared folder changed, in Ariadne or outside
   * it. Sent to windows that watch the project; `error` says why a copy
   * failed.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('sharedFiles.changed'),
    data: z.object({ projectId: ProjectId, error: z.string().optional() }),
  }),
] as const;
