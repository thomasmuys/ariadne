import { AGENTS_FILE, type InstructionsFileSave } from '@ariadne/contracts';
import { randomUUID } from 'node:crypto';
import {
  readFile,
  realpath,
  rename,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { RpcError } from '../rpc.ts';

/*
 * The project's instructions saved into a repository's AGENTS.md (#1074):
 * a new file, or a section added at the end of one that exists, between
 * two comments so a later save replaces it instead of adding another. The
 * change is left uncommitted for the user to review in Git.
 */

const START = '<!-- ariadne:project-instructions -->';
const END = '<!-- /ariadne:project-instructions -->';

/** The heading the section gets in a file that holds more. */
const HEADING = '## Project instructions';

/** Largest AGENTS.md changed; a longer one is no instructions file. */
const MAX_FILE_BYTES = 1024 * 1024;

/** Puts the file back as it was; settles with its path. */
type UndoSave = () => Promise<string>;

/** Undo per project and repository, for the latest saves. */
export type SavedFiles = Map<string, UndoSave>;

/** A save worked out, to show and then write. */
export interface SavedFile {
  save: InstructionsFileSave;
  write(): Promise<void>;
  /** After `write`: puts the file back, unless it changed since. */
  undo: UndoSave;
}

/** The file's text, or null when there is none. */
async function current(path: string): Promise<string | null> {
  const info = await stat(path).catch(() => undefined);
  if (!info) return null;
  if (!info.isFile())
    throw new RpcError('bad_request', `${AGENTS_FILE} there is not a file`);
  if (info.size > MAX_FILE_BYTES)
    throw new RpcError(
      'bad_request',
      `${AGENTS_FILE} there is over 1 MB: add the instructions to it by hand`,
    );
  return readFile(path, 'utf8');
}

/**
 * Writes `text` to `path` in one step, so a crash never leaves half a file,
 * keeping the file's permissions.
 */
async function replaceFile(path: string, text: string): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  const mode = (await stat(path).catch(() => undefined))?.mode;
  try {
    await writeFile(temporary, text, { encoding: 'utf8', mode });
    await rename(temporary, path);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

/** The file's new text, and how it changed. */
export function withInstructions(
  before: string | null,
  markdown: string,
): { text: string; how: InstructionsFileSave['how'] } {
  // The page's own text can't open or close the section.
  const body = markdown
    .replaceAll(START, '')
    .replaceAll(END, '')
    .trim()
    .replace(/\n{3,}/g, '\n\n');
  if (before === null || before.trim() === '')
    return { text: `${START}\n${body}\n${END}\n`, how: 'create' };
  const end = before.indexOf(END);
  // The start right before the end, so a stray start earlier never takes
  // the user's text between them.
  const start = end < 0 ? -1 : before.lastIndexOf(START, end);
  if (start >= 0) {
    const inner = before.slice(start + START.length, end);
    // Keep the heading the section had, if it had one.
    const heading = inner.trimStart().startsWith(HEADING)
      ? `${HEADING}\n\n`
      : '';
    return {
      text: `${before.slice(0, start)}${START}\n${heading}${body}\n${before.slice(end)}`,
      how: 'replace',
    };
  }
  if (before.includes(START) || before.includes(END))
    throw new RpcError(
      'bad_request',
      `${AGENTS_FILE} has only one of the comments around the instructions Ariadne saved there: remove it or put the other back, then save again`,
    );
  const sep = before.endsWith('\n') ? '\n' : '\n\n';
  return {
    text: `${before}${sep}${START}\n${HEADING}\n\n${body}\n${END}\n`,
    how: 'add',
  };
}

/**
 * The file to write for `path`: where a link there points, as long as that
 * is inside `root`.
 */
async function target(root: string, path: string): Promise<string> {
  const real = await realpath(path).catch(() => undefined);
  if (real === undefined) return path;
  const top = await realpath(root).catch(() => root);
  const from = relative(top, real);
  if (from.startsWith('..') || isAbsolute(from))
    throw new RpcError(
      'bad_request',
      `${AGENTS_FILE} there links to a file outside the repository: save into it by hand`,
    );
  return real;
}

/** Saving `markdown` into the AGENTS.md at the top of `root`. */
export async function savedFile(
  root: string,
  markdown: string,
): Promise<SavedFile> {
  const path = join(root, AGENTS_FILE);
  const written = await target(root, path);
  const before = await current(written);
  const { text, how } = withInstructions(before, markdown);
  return {
    save: { path, how },
    write: () => replaceFile(written, text),
    async undo() {
      const now = await readFile(written, 'utf8').catch(() => null);
      if (now !== text)
        throw new RpcError(
          'bad_request',
          `${AGENTS_FILE} changed since it was saved: undo the change in Git instead`,
        );
      if (before === null) await unlink(written);
      else await replaceFile(written, before);
      return path;
    },
  };
}
