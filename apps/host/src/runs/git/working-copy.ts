import { RunId, type WorkingCopy } from '@ariadne/contracts';
import { lstat, opendir, realpath } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { gitAs, mainRoot } from '../../git.ts';
import { isInside } from '../../projects.ts';
import type { RunRow } from '../records/records.ts';
import { RunError } from '../run-error.ts';

/** Trust neither a restored workspace's paths nor a folder swapped for a link. */
export async function copyRoot(
  row: RunRow,
  worktrees: string | undefined,
): Promise<string> {
  const dir = row.worktree;
  const unsafe = new RunError(
    'This is not the run’s own working copy. Check its folder and branch in Git.',
  );
  if (
    !dir ||
    !worktrees ||
    !RunId.safeParse(row.id).success ||
    resolve(dir) !== resolve(worktrees, row.id)
  )
    throw unsafe;
  const [parent, copy, folder] = await Promise.all([
    directory(worktrees),
    directory(dir),
    realpath(row.folder).catch(() => resolve(row.folder)),
  ]);
  if (!parent || !copy) throw unsafe;
  const path = await realpath(dir);
  if (isInside(folder, path) || isInside(path, folder)) throw unsafe;
  const root = await mainRoot(dir);
  if (!root || isInside(root, path) || isInside(path, root)) throw unsafe;
  if (!(await registered(root, path, row))) throw unsafe;
  return root;
}

async function directory(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory();
  } catch {
    throw new RunError(
      'Cannot find or read the working copy. Check that the folder is available and refresh.',
    );
  }
}

async function registered(
  root: string,
  path: string,
  row: RunRow,
): Promise<boolean> {
  // A normal checkout, a nested repository or a different branch isn't ours.
  const list = await gitAs({}, root, 'worktree', 'list', '--porcelain', '-z');
  const entry = list
    .split('\0\0')
    .slice(1)
    .find((item) => {
      const first = item.split('\0', 1)[0]!;
      return (
        first.startsWith('worktree ') && relative(first.slice(9), path) === ''
      );
    })
    ?.split('\0');
  // Continue here can detach the copy at the cloud commit.
  const detached =
    row.where === 'cloud' &&
    entry?.includes('detached') &&
    entry.includes('HEAD ' + row.cloudHead);
  if (detached) return true;
  return entry?.includes('branch refs/heads/' + row.branch) ?? false;
}

/** Remote-tracking refs are Git's last known answer, also available offline. */
export async function copyState(
  row: RunRow,
): Promise<{ state: WorkingCopy['state']; pushed: boolean }> {
  const dir = row.worktree!;
  const changes = await gitAs(
    {},
    dir,
    '--no-optional-locks',
    'status',
    '--porcelain',
    '--untracked-files=normal',
    '--ignore-submodules=none',
  );
  if (changes) return { state: 'local', pushed: false };
  // Nothing was committed: a branch still at its start has no work to lose.
  if (
    row.baseCommit !== null &&
    (await gitAs({}, dir, 'rev-parse', 'HEAD')).trim() === row.baseCommit
  )
    return { state: 'empty', pushed: true };
  const refs = (
    await gitAs(
      {},
      dir,
      'for-each-ref',
      '--contains=HEAD',
      '--format=%(refname)',
      'refs/heads',
      'refs/remotes',
    )
  ).split('\n');
  const pushed = refs.some((ref) => ref.startsWith('refs/remotes/'));
  const base = row.baseBranch;
  const merged =
    base !== null &&
    base !== row.branch &&
    (refs.includes('refs/heads/' + base) ||
      refs.includes('refs/remotes/origin/' + base));
  return { state: merged ? 'merged' : pushed ? 'pushed' : 'local', pushed };
}

/** Include ignored build output, never follow links into another folder. */
export async function copyBytes(path: string): Promise<number> {
  const folders = [path];
  let bytes = 0;
  while (folders.length) {
    const folder = folders.pop()!;
    const files: Promise<number>[] = [];
    for await (const entry of await opendir(folder)) {
      const file = join(folder, entry.name);
      if (entry.isDirectory()) folders.push(file);
      else if (entry.isFile())
        files.push(
          lstat(file).then(
            (info) => info.size,
            () => 0,
          ),
        );
      if (files.length === 32)
        for (const size of await Promise.all(files.splice(0))) bytes += size;
    }
    for (const size of await Promise.all(files)) bytes += size;
  }
  return bytes;
}
