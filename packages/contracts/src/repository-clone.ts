import { z } from 'zod';
import { NoParams } from './no-params.ts';
import { FolderPath, ProjectId } from './projects.ts';

/*
 * Cloning a repository into a project (epic #896, #1199): from its address,
 * as the project's identity, with progress per phase, Git LFS and Cancel.
 * The finished folder is linked to the project, with its address and
 * default branch recorded.
 */

/** Longest repository address the app takes. */
export const MAX_CLONE_ADDRESS_CHARS = 2_000;

/** Most clones the host keeps in its list, those still working included. */
export const MAX_LISTED_CLONES = 20;

/** The folder in the user's home new clones go in: `~/Code/<name>`. */
export const CLONES_PARENT = 'Code';

/** A repository's address as Git takes it, and what to call its folder. */
export interface CloneAddress {
  /** What `git clone` gets: an https or SSH address. */
  url: string;
  /** Its last part without `.git`: the folder's name. */
  name: string;
  /** The server, for messages (`github.com`). */
  host: string;
}

/** `owner/name`: a GitHub repository by its short name. */
const SHORT_NAME = /^([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})$/;
/** `git@host:path`: SSH in the short form Git and GitHub show. */
const SCP_LIKE = /^([A-Za-z0-9_.-]{1,100})@([A-Za-z0-9.-]{1,253}):([^:\s]+)$/;
/** Characters no folder name may hold on Windows, plus control characters. */
// eslint-disable-next-line no-control-regex -- control characters are refused in names
const UNSAFE_NAME = /[<>:"/\\|?*\x00-\x1f]/g;

/** What the address field says when it can't use what was typed. */
export const CLONE_ADDRESS_HELP =
  'Use an https or SSH address, such as https://github.com/owner/name, or owner/name for GitHub.';

/**
 * The repository a typed address names, or a sentence saying what is wrong.
 * Only https, http and SSH go to Git, never `file:`, `ext::` or options, so
 * a pasted address can't run a program or read another folder. An address
 * that carries a password or token is refused: sign in as the identity.
 */
export function cloneAddress(typed: string): CloneAddress | string {
  const text = typed.trim();
  if (text === '') return 'Type the repository’s address.';
  if (text.length > MAX_CLONE_ADDRESS_CHARS || /\s/.test(text))
    return CLONE_ADDRESS_HELP;
  const short = SHORT_NAME.exec(text);
  if (short?.[1] !== undefined && short[2] !== undefined)
    return named(`https://github.com/${short[1]}/${short[2]}`, 'github.com', [
      short[1],
      short[2],
    ]);
  const scp = SCP_LIKE.exec(text);
  if (scp?.[1] !== undefined && scp[2] !== undefined && scp[3] !== undefined)
    return [scp[1], scp[2], scp[3]].some(startsAsOption)
      ? CLONE_ADDRESS_HELP
      : named(text, scp[2], scp[3].split('/'));
  return fromUrl(text);
}

/** An address written as a URL: https, http or ssh. */
/** A user, server or path SSH could read as one of its options. */
function startsAsOption(part: string): boolean {
  return part.startsWith('-');
}

function fromUrl(text: string): CloneAddress | string {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return CLONE_ADDRESS_HELP;
  }
  if (
    !['https:', 'http:', 'ssh:'].includes(url.protocol) ||
    url.host === '' ||
    startsAsOption(decodeName(url.username)) ||
    startsAsOption(url.hostname)
  )
    return CLONE_ADDRESS_HELP;
  if (url.password !== '' || (url.protocol !== 'ssh:' && url.username !== ''))
    return 'Leave the password or token out of the address: Ariadne clones as the project’s identity, so sign in there instead.';
  const parts = url.pathname.split('/').filter((part) => part !== '');
  if (url.hostname === 'github.com' && parts.length > 2) {
    // A link to a file or branch on GitHub names its repository first.
    const [owner = '', repo = ''] = parts;
    return named(`https://github.com/${owner}/${repo}`, 'github.com', [
      owner,
      repo,
    ]);
  }
  url.hash = '';
  url.search = '';
  return named(url.toString(), url.hostname, parts);
}

function named(
  url: string,
  host: string,
  parts: readonly string[],
): CloneAddress | string {
  const last = parts.filter((part) => part !== '').at(-1) ?? '';
  const name = decodeName(last)
    .replace(/\.git$/i, '')
    .replace(UNSAFE_NAME, '-')
    .slice(0, 100);
  if (name === '' || /^\.+$/.test(name))
    return 'The address doesn’t name a repository: it should end in its name, such as …/owner/name.';
  return { url, name, host };
}

function decodeName(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export const CloneId = z.uuid();

/**
 * Where a clone is: `starting` (connecting), `counting` (the server
 * prepares), `receiving` (downloading), `resolving` (Git checks what came),
 * `checkout` (writing files), `lfs` (downloading large files) and
 * `linking` (finding its default branch and linking it).
 */
export const ClonePhase = z.enum([
  'starting',
  'counting',
  'receiving',
  'resolving',
  'checkout',
  'lfs',
  'linking',
]);
export type ClonePhase = z.infer<typeof ClonePhase>;

/**
 * Why a clone failed, so the app offers the fix:
 * - `access`: the identity can't see the repository (private, signed out,
 *   or a wrong address): **Sign in as …**.
 * - `offline`: the server can't be reached: **Try again**.
 * - `host-key`: SSH to a server this computer has never trusted.
 * - `folder`: the folder can't be written, or is not empty: **Pick another folder**.
 * - `disk-full`: **Pick another folder** on another disk.
 * - `no-git`: Git is not installed.
 * - `project`: the project was deleted or archived meanwhile.
 * - `failed`: anything else, with Git's own words.
 */
export const CloneProblemKind = z.enum([
  'access',
  'offline',
  'host-key',
  'folder',
  'disk-full',
  'no-git',
  'project',
  'failed',
]);
export type CloneProblemKind = z.infer<typeof CloneProblemKind>;

export const RepositoryClone = z.object({
  id: CloneId,
  projectId: ProjectId,
  /** What `git clone` got. */
  url: z.string().max(MAX_CLONE_ADDRESS_CHARS),
  /** The repository's name, as its folder is named. */
  name: z.string().max(300),
  folder: FolderPath,
  /** Who it clones as: the project's identity at the start. */
  identityName: z.string().max(300),
  /** That identity's id, for **Sign in as …**. */
  identityId: z.string().max(100),
  state: z.enum(['cloning', 'done', 'failed', 'cancelled']),
  phase: ClonePhase,
  /** How far the phase is, 0 to 100; null when Git doesn't say. */
  percent: z.number().min(0).max(100).nullable(),
  /** What Git says beside it: `12.4 MiB, 3.1 MiB/s`. Empty for nothing. */
  detail: z.string().max(200),
  /** Once done: the branch the server names as its default; null for an empty repository. */
  defaultBranch: z.string().max(300).nullable(),
  problem: z
    .object({ kind: CloneProblemKind, message: z.string().max(2_000) })
    .nullable(),
  /** Something to know about a clone that worked, such as missing Git LFS. */
  warning: z.string().max(1_000).nullable(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
});
export type RepositoryClone = z.infer<typeof RepositoryClone>;

/** Where a new clone would go, and who it would clone as. */
export const CloneTarget = z.object({
  folder: FolderPath,
  /** The folder is there and holds files: the clone can't go in it. */
  taken: z.boolean(),
  identityName: z.string().max(300),
  /** The identity's GitHub account, if it names one. */
  github: z.string().max(100).nullable(),
});
export type CloneTarget = z.infer<typeof CloneTarget>;

export const RepositoryCloneMethods = {
  /**
   * Where a repository named `name` would be cloned for the project:
   * `~/Code/<name>`, or `<parent>/<name>` for a parent the user picked.
   * Past a folder that holds files, the next free `<name>-2`… is offered.
   */
  'repositories.cloneTarget': {
    params: z.object({
      projectId: ProjectId,
      name: z.string().min(1).max(300),
      parent: FolderPath.optional(),
    }),
    result: CloneTarget,
  },
  /** Starts cloning `address` into `folder` (missing or empty) as the project's identity. */
  'repositories.clone': {
    params: z.object({
      projectId: ProjectId,
      address: z.string().max(MAX_CLONE_ADDRESS_CHARS),
      folder: FolderPath,
    }),
    result: RepositoryClone,
  },
  /** Stops a clone and removes what it wrote. */
  'repositories.cancelClone': {
    params: z.object({ id: CloneId }),
    result: RepositoryClone,
  },
  /** Takes a clone that ended out of the list. */
  'repositories.dismissClone': {
    params: z.object({ id: CloneId }),
    result: z.object({ ok: z.literal(true) }),
  },
  /** Clones working now and those that ended since the host started, newest first. */
  'repositories.clones': {
    params: NoParams,
    result: z.array(RepositoryClone).max(MAX_LISTED_CLONES),
  },
} as const;

export const RepositoryCloneEvents = [
  /**
   * The list of clones changed: one started, moved on, ended or was
   * dismissed. Every window hears it, a few times a second at most.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('repositories.clones'),
    data: z.array(RepositoryClone).max(MAX_LISTED_CLONES),
  }),
] as const;
