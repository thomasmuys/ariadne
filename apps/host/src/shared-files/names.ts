import { lstat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { RpcError } from '../rpc.ts';

/** Most numbered names (`name 2`, `name 3`…) tried for one new file. */
const MAX_TRIES = 1000;

/** `report.pdf` as `report 2.pdf`; a folder keeps any dot in its name. */
function numbered(name: string, n: number, folder: boolean): string {
  // `extname('.env')` is '': a dot file is all name.
  const ext = folder ? '' : extname(name);
  return `${ext ? name.slice(0, -ext.length) : name} ${n}${ext}`;
}

async function taken(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    () => false,
  );
}

/**
 * A name in `folder` that is not taken on disk or by `reserved` (names a
 * batch is about to use): `name` itself, else `name 2`, `name 3`… The
 * name chosen is added to `reserved`.
 */
export async function freeName(options: {
  folder: string;
  name: string;
  isFolder: boolean;
  reserved?: Set<string>;
}): Promise<string> {
  const { folder, name, isFolder, reserved = new Set() } = options;
  for (let n = 1; n <= MAX_TRIES; n++) {
    const candidate = n === 1 ? name : numbered(name, n, isFolder);
    const key = candidate.toLowerCase();
    if (reserved.has(key) || (await taken(join(folder, candidate)))) continue;
    reserved.add(key);
    return candidate;
  }
  throw new RpcError(
    'bad_request',
    `Every name like ${name} is taken in that folder. Rename some first.`,
  );
}
