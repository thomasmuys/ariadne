import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { wordAt } from './words.ts';

/** Files in one folder of the generated tree, as in a real repository. */
const PER_FOLDER = 100;
/** Folders in one folder above that. */
const FOLDERS_PER_FOLDER = 30;
const EXTENSIONS = ['ts', 'ts', 'ts', 'json', 'png', 'md', 'glsl', 'wav'];
/** Files Ariadne leaves out of search inside files: a zero byte marks them. */
const BINARY = new Set(['png', 'wav']);
/** Lines in the shortest text file; the longest has `LINES + LINE_SPREAD - 1`. */
const LINES = 8;
const LINE_SPREAD = 33;
/** Written last, so a folder cut short by a crash is made again. */
const DONE = '.benchmark-files';
/**
 * Raise when `fileAt` or `contentAt` changes, so folders kept from before
 * are made again.
 */
const LAYOUT = 2;

/** The path of file `at` inside the generated tree. */
export function fileAt(at: number): string {
  const folder = Math.floor(at / PER_FOLDER);
  const top = Math.floor(folder / FOLDERS_PER_FOLDER);
  const extension = EXTENSIONS[at % EXTENSIONS.length] ?? 'txt';
  return join(
    `${wordAt(top)}-${top}`,
    `${wordAt(folder + 3)}-${folder}`,
    `${wordAt(at + 11)}-${at}.${extension}`,
  );
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * A name in the code of file `at` that no other file of its folder holds,
 * for a search inside files to find (`codeNameAt(12)` is `crafting12Boss`). The number
 * sits between the words, so no name holds another.
 */
export function codeNameAt(at: number): string {
  return `${wordAt(at)}${at}${capital(wordAt(at * 7 + 5))}`;
}

/** The file at or just before `at` that holds text: a code file. */
export function textFileAt(at: number): number {
  return at - (at % EXTENSIONS.length);
}

/**
 * What file `at` holds: for the code and text files, 8 to 40 lines (about
 * 1.2 KB on average) of code names made of the seeded words, with
 * `codeNameAt(at)` on the first line; for images and sounds, a few bytes
 * with a zero, which Ariadne leaves out as binary.
 */
export function contentAt(at: number): string | Buffer {
  const extension = EXTENSIONS[at % EXTENSIONS.length] ?? 'txt';
  if (BINARY.has(extension)) return Buffer.from([0x89, 0, at % 256, 0x1a]);
  const lines = [`export const ${codeNameAt(at)} = ${at};`];
  const count = LINES + (at % LINE_SPREAD);
  for (let line = 1; line < count; line++) {
    const word = wordAt(at + line * 3);
    const other = capital(wordAt(at * 5 + line));
    lines.push(
      `  ${word}${other}(${wordAt(line)}, ${line}); // ${wordAt(at + line)} ${word}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Fills `root` with `count` files in a tree like a big code repository
 * with its assets, holding `contentAt` for search inside files to read. A
 * folder already made for the same count and layout is kept. The tree is
 * made beside `root` and moved in when complete, so two runs at once never
 * see or delete each other's half-made tree.
 */
export function makeFolder(root: string, count: number): void {
  const marker = `${LAYOUT}:${count}`;
  const isMade = () => {
    const done = join(root, DONE);
    return existsSync(done) && readFileSync(done, 'utf8') === marker;
  };
  if (isMade()) return;
  const making = `${root}.${process.pid}-${randomUUID()}`;
  try {
    mkdirSync(making, { recursive: true });
    let folder = '';
    for (let at = 0; at < count; at++) {
      const path = join(making, fileAt(at));
      const parent = join(path, '..');
      if (parent !== folder) {
        mkdirSync(parent, { recursive: true });
        folder = parent;
      }
      writeFileSync(path, contentAt(at));
    }
    writeFileSync(join(making, DONE), marker);
    // Made for another count or layout, or cut short: replace it.
    if (!isMade()) rmSync(root, { recursive: true, force: true });
    renameSync(making, root);
  } catch (error) {
    // Another run moved its tree in first.
    if (!isMade()) throw error;
  } finally {
    rmSync(making, { recursive: true, force: true });
  }
}
