import { cutInstructions } from '@ariadne/contracts';
import { open, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { inTime } from '../acp/settings-file.ts';
import { foldersDown } from './agent-files.ts';

/*
 * A repository's own instruction files as chats read them (#1074), the way
 * Claude Code reads them: in each folder from the repository's top down to
 * the linked folder, CLAUDE.md first and then AGENTS.md, each followed by
 * the files it imports with `@path`. A file another one imports is read
 * once, so a CLAUDE.md that only says `@AGENTS.md` sends AGENTS.md once.
 * Repository text is untrusted: every file is capped, imports stay inside
 * the repository and go at most `MAX_IMPORT_DEPTH` deep, and each read
 * gives up after a few seconds.
 */

/** The names chats look for in each folder, in the order they are sent. */
const NAMES = ['CLAUDE.md', 'AGENTS.md'] as const;

/** Most of one file read, in bytes; the rest is cut. */
const MAX_FILE_BYTES = 64 * 1024;

/** How many imports deep a file is followed, as Claude Code does (5 hops). */
const MAX_IMPORT_DEPTH = 5;

/** Most imports followed from one file. */
const MAX_IMPORTS_PER_FILE = 20;

/** Most files read from one repository, imports included. */
const MAX_FILES = 20;

/** One instruction file as a chat gets it. */
interface RepositoryFile {
  /** Its path from the repository's top, `/`-separated. */
  path: string;
  text: string;
  /** Past `MAX_FILE_BYTES`: only the start was read. */
  cut: boolean;
}

/** A repository's instruction files, read for chats. */
export interface RepositoryRead {
  /** Its top folder, or the linked folder when it is in no repository. */
  root: string;
  name: string;
  files: RepositoryFile[];
}

/** The start of the file at `path`, or undefined when it is no small text file. */
async function readStart(
  path: string,
): Promise<{ text: string; cut: boolean } | undefined> {
  return inTime(
    (async () => {
      const info = await stat(path);
      if (!info.isFile()) return undefined;
      const file = await open(path, 'r');
      try {
        const buffer = Buffer.alloc(MAX_FILE_BYTES + 1);
        const { bytesRead } = await file.read({ buffer, position: 0 });
        const text = buffer.subarray(0, bytesRead).toString('utf8');
        // A binary file is no instructions.
        if (text.includes('\0')) return undefined;
        if (bytesRead <= MAX_FILE_BYTES) return { text, cut: false };
        return { text: cutInstructions(text, MAX_FILE_BYTES).text, cut: true };
      } finally {
        await file.close();
      }
    })().catch(() => undefined),
  );
}

/** Characters that end an import's path without being part of it. */
const TRAILING = /[.,;:!?)\]'"]+$/;

/**
 * The paths `text` imports with `@path`, as Claude Code reads them: words
 * that start with `@` outside code blocks and code spans, which look like
 * a file (they hold a `/` or a `.`).
 */
export function importsOf(text: string): string[] {
  const found: string[] = [];
  let fence: string | undefined;
  for (const line of text.split('\n')) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker !== undefined) {
      // A fence of backticks ends at backticks, one of tildes at tildes.
      if (fence === undefined) fence = marker.slice(0, 1);
      else if (marker.startsWith(fence)) fence = undefined;
      continue;
    }
    if (fence !== undefined) continue;
    // Code spans sit between backticks: keep what is outside them.
    const outside = line
      .split('`')
      .filter((_, index) => index % 2 === 0)
      .join(' ');
    for (const match of outside.matchAll(/(?:^|\s)@(\S+)/g)) {
      const path = (match[1] ?? '').replace(TRAILING, '');
      if (path === '' || path.startsWith('@')) continue;
      if (!path.includes('/') && !path.includes('.')) continue;
      found.push(path);
      if (found.length >= MAX_IMPORTS_PER_FILE) return found;
    }
  }
  return found;
}

/** Whether `path` lies inside `top` (or is it). */
const within = (top: string, path: string): boolean => {
  const from = relative(top, path);
  return from === '' || (!from.startsWith('..') && !isAbsolute(from));
};

/** Reads one repository's files for chats. */
class Reader {
  readonly files: RepositoryFile[] = [];
  readonly #seen = new Set<string>();
  readonly #top: string;
  readonly #realTop: string;

  constructor(top: string, realTop: string) {
    this.#top = top;
    this.#realTop = realTop;
  }

  /** Reads the file at `path` and what it imports, unless read already. */
  async read(path: string, depth: number): Promise<void> {
    if (this.files.length >= MAX_FILES) return;
    // A link may point anywhere: only files really inside the repository.
    const real = await inTime(realpath(path).catch(() => undefined));
    if (real === undefined || !within(this.#realTop, real)) return;
    if (this.#seen.has(real)) return;
    const found = await readStart(real);
    if (!found) return;
    this.#seen.add(real);
    this.files.push({
      path: relative(this.#top, path).split(sep).join('/'),
      ...found,
    });
    if (depth >= MAX_IMPORT_DEPTH) return;
    for (const imported of importsOf(found.text)) {
      // `~/…` is the user's home, outside the repository.
      if (imported.startsWith('~')) continue;
      const target = isAbsolute(imported)
        ? imported
        : join(dirname(path), imported);
      if (within(this.#top, target)) await this.read(target, depth + 1);
    }
  }
}

/**
 * The instruction files chats get from the repository that `folders` (all
 * in the same one, each there on disk) belong to.
 */
export async function readRepository(
  top: string,
  folders: readonly string[],
): Promise<RepositoryRead> {
  const realTop = (await inTime(realpath(top).catch(() => undefined))) ?? top;
  const reader = new Reader(top, realTop);
  const walked = new Set<string>();
  for (const folder of folders)
    for (const at of foldersDown(folder)) {
      if (walked.has(at)) continue;
      walked.add(at);
      for (const name of NAMES) await reader.read(join(at, name), 0);
    }
  return { root: top, name: basename(top) || top, files: reader.files };
}

/** The repository's top folder for `folder`: the first of `foldersDown`. */
export const repositoryTopOf = (folder: string): string =>
  foldersDown(folder)[0] ?? folder;
