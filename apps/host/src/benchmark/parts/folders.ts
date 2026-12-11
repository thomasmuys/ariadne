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
/** Written last, so a folder cut short by a crash is made again. */
const DONE = '.benchmark-files';
/** Raise when `fileAt` changes, so folders kept from before are made again. */
const LAYOUT = 1;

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

/**
 * Fills `root` with `count` empty files in a tree like a big code
 * repository with its assets. Ariadne only lists linked folders, so the
 * files stay empty. A folder already made for the same count and layout is
 * kept. The tree is made beside `root` and moved in when complete, so two
 * runs at once never see or delete each other's half-made tree.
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
      writeFileSync(path, '');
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
