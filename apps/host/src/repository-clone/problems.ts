import type { CloneProblemKind } from '@ariadne/contracts';

/** A clone's failure, in words for the user. */
export interface CloneProblem {
  kind: CloneProblemKind;
  message: string;
}

/** What the words of a failure are about. */
export interface ProblemContext {
  /** The repository's name. */
  name: string;
  /** Its server (`github.com`). */
  host: string;
  folder: string;
  identityName: string;
}

/** Git's words for each kind of failure, checked in order. */
const SIGNS: readonly (readonly [CloneProblemKind, readonly string[]])[] = [
  ['disk-full', ['no space left on device', 'disk quota exceeded']],
  ['host-key', ['host key verification failed']],
  [
    'folder',
    [
      'could not create',
      'already exists and is not an empty directory',
      'unable to create',
      'read-only file system',
    ],
  ],
  [
    'offline',
    [
      'could not resolve host',
      'could not resolve hostname',
      'failed to connect',
      'connection timed out',
      'operation timed out',
      'network is unreachable',
      'connection refused',
      'temporary failure in name resolution',
    ],
  ],
  [
    'access',
    [
      'repository not found',
      'authentication failed',
      'could not read username',
      'could not read password',
      'permission denied',
      'terminal prompts disabled',
      'returned error: 401',
      'returned error: 403',
      'returned error: 404',
      'could not read from remote repository',
      'does not appear to be a git repository',
    ],
  ],
];

/**
 * What went wrong, from what Git printed: the kind, so the app offers the
 * fix, and a sentence a user can act on. Git's own last `fatal:` line is
 * kept for anything it doesn't know.
 */
export function cloneProblem(
  output: string,
  context: ProblemContext,
): CloneProblem {
  const lower = output.toLowerCase();
  const kind =
    SIGNS.find(([, signs]) =>
      signs.some((sign) => lower.includes(sign)),
    )?.[0] ?? 'failed';
  return { kind, message: messageFor(kind, output, context) };
}

function messageFor(
  kind: CloneProblemKind,
  output: string,
  { name, host, folder, identityName }: ProblemContext,
): string {
  switch (kind) {
    case 'disk-full':
      return 'The disk is full. Free some space, or pick a folder on another disk.';
    case 'host-key':
      return `This computer has never connected to ${host} over SSH, so Git can’t trust it yet. Use the https address, or connect once from a terminal with ssh -T git@${host}.`;
    case 'folder':
      return `Git can’t write to ${folder}. Pick another folder.`;
    case 'offline':
      return `Can’t reach ${host}. Check that this computer is online, then try again.`;
    case 'access':
      return `${identityName} can’t get ${name} from ${host}. The repository may be private or the address wrong, or ${identityName} may need to sign in to ${host}.`;
    case 'no-git':
      return 'Git is not installed on this computer. Install Git, then try again.';
    case 'project':
      return 'The project was deleted while the repository was cloning.';
    case 'failed':
      return `The clone failed: ${lastFatal(output)}`;
  }
}

/** Git's own reason: its last `fatal:` or `error:` line, or its last line. */
function lastFatal(output: string): string {
  const lines = output
    .split(/\r|\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const fatal = lines.findLast((line) => /^(?:fatal|error):/i.test(line));
  const said = (fatal ?? lines.at(-1) ?? 'Git gave no reason.').replace(
    /^(?:fatal|error):\s*/i,
    '',
  );
  return said.length > 500 ? `${said.slice(0, 500)}…` : said;
}
