import {
  FolderPath,
  MAX_ATTACHMENT_TEXT_CHARS,
  MAX_PDF_BYTES,
  MAX_SHARED_TEXT_CHARS,
  SharedName,
  sizeLabel,
  sniffImageType,
  type Project,
  type SharedEntry,
} from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { isAbsolute, join, relative, sep } from 'node:path';
import { z } from 'zod';
import { bytesText } from '../conversations/attachments.ts';
import { failure, text } from '../mcp-answer.ts';
import { findProject, ProjectRef, projectName } from '../mcp-projects.ts';
import type { SharedFolders } from '../project-context/shared-folder.ts';
import type { ProjectStore } from '../projects.ts';
import { RpcError } from '../rpc.ts';
import type { SharedFiles } from './shared-files.ts';

/** What the shared file tools work with: the feature's files and folders. */
export interface SharedFileTools {
  files: Pick<
    SharedFiles,
    'list' | 'read' | 'addText' | 'newFolder' | 'rename'
  >;
  folders: Pick<SharedFolders, 'pathOf'>;
}

/**
 * What a write tool changed, under `SHARED_CHANGE` in its answer's `_meta`,
 * so the chat can record it with Undo (`conversations/shared-file-changes.ts`).
 */
export const SharedChange = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('added'),
    projectId: z.string(),
    path: FolderPath,
    hash: z.string(),
  }),
  z.object({
    kind: z.literal('folder'),
    projectId: z.string(),
    path: FolderPath,
  }),
  z.object({
    kind: z.literal('renamed'),
    projectId: z.string(),
    from: FolderPath,
    to: FolderPath,
  }),
]);
export type SharedChange = z.infer<typeof SharedChange>;

/** Where in a tool answer's `_meta` its change is. */
export const SHARED_CHANGE = 'ariadne/sharedChange';

/** A path inside the shared folder, as the model gives it. */
const InsidePath = z
  .string()
  .trim()
  .min(1)
  .max(4096)
  .describe(
    'A path inside the shared folder with / between folders, such as reports/summary.md, or a full path',
  );

/** A project's shared folder, or why there is none, in words for the model. */
function sharedRoot(
  { folders }: SharedFileTools,
  projects: ProjectStore | undefined,
  ref: string,
): { project: Project; root: string } {
  const project = findProject(projects, ref);
  const root = folders.pathOf(project.id);
  if (root === null)
    throw new RpcError(
      'bad_request',
      `${projectName(project)} has no shared folder yet. The user can make one from Shared files on the project’s home.`,
    );
  return { project, root };
}

/** `path` as a full path: relative ones are inside the shared folder. */
const fullPath = (root: string, path: string | undefined): string =>
  path === undefined || path === '' || path === '.'
    ? root
    : isAbsolute(path)
      ? path
      : join(root, ...path.split('/'));

/** A full path as the model reads it: inside the shared folder, with `/`. */
const shown = (root: string, path: string): string =>
  relative(root, path).split(sep).join('/') || '.';

/** An entry as one line of `list_shared_files`. */
function entryLine(root: string, entry: SharedEntry): string {
  const name = shown(root, entry.path);
  if (entry.kind === 'folder') return `- ${name}/ (folder)`;
  const size = entry.size === undefined ? '' : ` · ${sizeLabel(entry.size)}`;
  const added = ` · added ${entry.addedAt.slice(0, 10)}`;
  return `- ${name}${size}${added}${entry.new ? ' · new' : ''}`;
}

/** Runs a tool, answering a refusal (a project, file or name problem) in words. */
async function answering(
  work: () => Promise<ReturnType<typeof text>>,
): Promise<ReturnType<typeof text>> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof RpcError && error.code === 'bad_request')
      return failure(error.message);
    throw error;
  }
}

/** An answer that also says what changed, for the chat's Undo. */
const changed = (words: string, change: SharedChange) => ({
  ...text(words),
  _meta: { [SHARED_CHANGE]: change },
});

/**
 * Tools for a project's shared folder (#1183): list it, read a file's text
 * (PDFs too), write a new text file, make a folder and rename. They work
 * through the same checks as the list on the project's home, so nothing
 * outside the shared folder is reached, and every window hears the change.
 * Files are never overwritten or deleted here.
 */
export function registerSharedFileTools(
  server: McpServer,
  tools: SharedFileTools,
  projects: ProjectStore | undefined,
): void {
  const at = (ref: string) => sharedRoot(tools, projects, ref);
  registerReadTools(server, tools.files, at);
  registerWriteTools(server, tools.files, at);
}

/** A project's shared folder, found from what the model named. */
type SharedRootOf = (ref: string) => { project: Project; root: string };

/** `list_shared_files` and `read_shared_file`. */
function registerReadTools(
  server: McpServer,
  files: SharedFileTools['files'],
  at: SharedRootOf,
): void {
  server.registerTool(
    'list_shared_files',
    {
      title: 'List shared files',
      description:
        'List a folder of a project’s shared folder, which the user and every agent in the project read and write: folders first, then files with their size, when they came in and whether they are new since the user last looked. Leave out folder for the top. Read a file with read_shared_file.',
      inputSchema: { project: ProjectRef, folder: InsidePath.optional() },
      annotations: { readOnlyHint: true },
    },
    ({ project: ref, folder }) =>
      answering(async () => {
        const { project, root } = at(ref);
        const listing = await files.list(project.id, fullPath(root, folder));
        const where = shown(root, listing.path);
        const head = `Shared folder of ${projectName(project)}: ${root}${where === '.' ? '' : `\nIn ${where}/:`}`;
        if (listing.entries.length === 0)
          return text(`${head}\nThis folder is empty.`);
        const lines = listing.entries.map((entry) => entryLine(root, entry));
        const more = listing.truncated
          ? '\nOnly the first ones are listed: look inside a folder for more.'
          : '';
        return text(`${head}\n${lines.join('\n')}${more}`);
      }),
  );

  server.registerTool(
    'read_shared_file',
    {
      title: 'Read shared file',
      description:
        'Read the text of a file in a project’s shared folder: text files, and PDFs as their text. Long files are cut. Pictures can’t be read here; the user can attach one to their question with @.',
      inputSchema: { project: ProjectRef, path: InsidePath },
      annotations: { readOnlyHint: true },
    },
    ({ project: ref, path }, { signal }) =>
      answering(async () => {
        const { project, root } = at(ref);
        const file = await files.read(project.id, fullPath(root, path), {
          most: MAX_PDF_BYTES,
          what: 'files',
        });
        const name = shown(root, file.path);
        if (sniffImageType(file.bytes))
          return failure(
            `${name} is a picture, which can’t be read as text. The user can attach it to their question with @.`,
          );
        const read = await bytesText(file.bytes, signal);
        if ('problem' in read)
          return failure(`${name} can’t be read: ${read.problem}`);
        const cut = read.cut
          ? `\n\n[Cut at ${MAX_ATTACHMENT_TEXT_CHARS.toLocaleString('en')} characters.]`
          : '';
        return text(`${name}:\n\n${read.text}${cut}`);
      }),
  );
}

/** `add_shared_file`, `new_shared_folder` and `rename_shared_file`, each with what the chat's Undo needs. */
function registerWriteTools(
  server: McpServer,
  files: SharedFileTools['files'],
  at: SharedRootOf,
): void {
  server.registerTool(
    'add_shared_file',
    {
      title: 'Add a file to shared files',
      description:
        'Write a new text file (a report, notes, Markdown, CSV, code) into a project’s shared folder, where the user and every agent in the project see it. A name that is taken gets a number, so nothing is overwritten. Leave out folder for the top; the folder must be there (make one with new_shared_folder).',
      inputSchema: {
        project: ProjectRef,
        name: SharedName.describe(
          'The file’s name with its extension, such as summary.md',
        ),
        text: z.string().max(MAX_SHARED_TEXT_CHARS),
        folder: InsidePath.optional(),
      },
    },
    ({ project: ref, name, text: body, folder }) =>
      answering(async () => {
        const { project, root } = at(ref);
        const { path, hash } = await files.addText({
          projectId: project.id,
          folder: fullPath(root, folder),
          name,
          text: body,
        });
        return changed(
          `Wrote ${shown(root, path)} in the shared folder of ${projectName(project)} (${path}).`,
          { kind: 'added', projectId: project.id, path, hash },
        );
      }),
  );

  server.registerTool(
    'new_shared_folder',
    {
      title: 'Make a folder in shared files',
      description:
        'Make a folder in a project’s shared folder, to keep files together. A name that is taken gets a number. Leave out folder to make it at the top.',
      inputSchema: {
        project: ProjectRef,
        name: SharedName,
        folder: InsidePath.optional(),
      },
    },
    ({ project: ref, name, folder }) =>
      answering(async () => {
        const { project, root } = at(ref);
        const path = await files.newFolder(
          project.id,
          fullPath(root, folder),
          name,
        );
        return changed(
          `Made the folder ${shown(root, path)}/ in the shared folder of ${projectName(project)}.`,
          { kind: 'folder', projectId: project.id, path },
        );
      }),
  );

  server.registerTool(
    'rename_shared_file',
    {
      title: 'Rename shared file',
      description:
        'Rename a file or folder in a project’s shared folder. It stays in its folder; a name that is taken is refused. Rename only when the user asks.',
      inputSchema: { project: ProjectRef, path: InsidePath, name: SharedName },
      annotations: { idempotentHint: true },
    },
    ({ project: ref, path, name }) =>
      answering(async () => {
        const { project, root } = at(ref);
        const from = fullPath(root, path);
        const to = await files.rename(project.id, from, name);
        const words = `Renamed ${shown(root, from)} to ${shown(root, to)}.`;
        return to === from
          ? text(words)
          : changed(words, {
              kind: 'renamed',
              projectId: project.id,
              from,
              to,
            });
      }),
  );
}
