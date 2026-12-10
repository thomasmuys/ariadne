import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { wordAt } from './words.ts';

/** Files in one folder of the generated tree, as in a real repository. */
const PER_FOLDER = 100;
/** Folders in one folder above that. */
const FOLDERS_PER_FOLDER = 30;
const EXTENSIONS = ['ts', 'ts', 'ts', 'json', 'png', 'md', 'glsl', 'wav'];
/** Written last, so a folder cut short by a crash is made again. */
const DONE = '.benchmark-files';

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
 * files stay empty. A folder already made for the same count is kept.
 */
export function makeFolder(root: string, count: number): void {
  const done = join(root, DONE);
  if (existsSync(done) && readFileSync(done, 'utf8') === String(count)) return;
  // Made for another count, or cut short: start again, or extra files stay.
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  let folder = '';
  for (let at = 0; at < count; at++) {
    const path = join(root, fileAt(at));
    const parent = join(path, '..');
    if (parent !== folder) {
      mkdirSync(parent, { recursive: true });
      folder = parent;
    }
    writeFileSync(path, '');
  }
  writeFileSync(done, String(count));
}
