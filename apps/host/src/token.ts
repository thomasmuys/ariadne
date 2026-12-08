import { HostConnectionInfo, HostToken } from '@ariadne/contracts';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';

/** Creates a fresh random token for one host launch. */
export function createHostToken(): HostToken {
  return randomBytes(32).toString('base64url');
}

/** Compares a presented token with the expected one in constant time. */
export function tokensMatch(
  presented: string | undefined,
  expected: string,
): boolean {
  if (presented === undefined) return false;
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Writes the connection file where local clients (the desktop app, the MCP
 * bridge) can read it. Written to a temporary file first so a reader never
 * sees half a file.
 *
 * On POSIX the file is 0600 in a 0700 folder. Windows ignores these modes:
 * there the data folder must sit inside the user's profile, whose default
 * permissions already keep other users out.
 */
export function writeConnectionFile(
  path: string,
  info: HostConnectionInfo,
): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${process.pid}.tmp`;
  rmSync(temporary, { force: true });
  try {
    writeFileSync(temporary, JSON.stringify(info), { mode: 0o600, flag: 'wx' });
    chmodSync(temporary, 0o600);
    renameWithRetry(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

/**
 * On Windows a rename fails while antivirus, the indexer or a reader briefly
 * holds the target open, so retry a few times before giving up.
 */
function renameWithRetry(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const transient =
        code === 'EPERM' || code === 'EACCES' || code === 'EBUSY';
      if (!transient || attempt >= 4) throw error;
      Atomics.wait(
        new Int32Array(new SharedArrayBuffer(4)),
        0,
        0,
        50 * (attempt + 1),
      );
    }
  }
}

/** Reads the connection file, or undefined if it is missing or invalid. */
export function readConnectionFile(
  path: string,
): HostConnectionInfo | undefined {
  try {
    const parsed = HostConnectionInfo.safeParse(
      JSON.parse(readFileSync(path, 'utf8')),
    );
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Removes the connection file, but only if it still belongs to this token:
 * a newer host may already have replaced it. A host that renames its file in
 * between the read and the removal is not covered; that window is tiny and the
 * newer host can be restarted.
 */
export function removeConnectionFile(path: string, token: HostToken): void {
  const current = readConnectionFile(path);
  if (current && tokensMatch(current.token, token)) {
    rmSync(path, { force: true });
  }
}
