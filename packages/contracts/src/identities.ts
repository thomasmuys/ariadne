import { z } from 'zod';
import {
  connectionHarness,
  ConnectionId,
  FolderHarness,
  type RunHarness,
} from './connection-ids.ts';
import { BrowserProfileId } from './browser-profile.ts';
import { SignInProgress } from './sign-in.ts';
import { NoParams } from './no-params.ts';

/**
 * Identities: who Ariadne works as in a project, such as "Personal" or
 * "Work". Each names one connection per tool, so a project's runs and
 * assistant replies sign in as that identity's accounts. One identity is
 * the default: projects that pick none, and everything outside a project
 * (Mail, the daily note), work as it. Ariadne makes "Personal" from each
 * tool's own connection on first start, so nothing changes until the user
 * adds another.
 */

export const IdentityId = z.uuid();
export type IdentityId = z.infer<typeof IdentityId>;

/** Longest name an identity can have, in characters. */
export const MAX_IDENTITY_NAME_CHARS = 60;

/** Most identities the user can have. */
export const MAX_IDENTITIES = 20;

/** What the identity Ariadne makes first is called. */
export const FIRST_IDENTITY_NAME = 'Personal';

/** A name the user typed, on one line. */
export const IdentityName = z
  .string()
  .max(1000)
  .transform((name) => name.replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(1, 'Give it a name').max(MAX_IDENTITY_NAME_CHARS));

/**
 * The connection an identity uses for each tool that can have more than
 * one; each must be a connection of that tool. Antigravity CLI and Copilot
 * CLI have one connection each, which every identity shares.
 */
export const IdentityConnections = z
  .object({ claude: ConnectionId, codex: ConnectionId, gemini: ConnectionId })
  .refine(
    (connections) =>
      FolderHarness.options.every(
        (harness) => connectionHarness(connections[harness]) === harness,
      ),
    'Each tool needs one of its own connections',
  );
export type IdentityConnections = z.infer<typeof IdentityConnections>;

/** Each tool's own connection: what "Personal" starts with. */
export const OWN_CONNECTIONS: IdentityConnections = {
  claude: 'claude',
  codex: 'codex',
  gemini: 'gemini',
};

/** Text on one line, without control characters; empty means none. */
function oneLine(max: number, message: string) {
  return z
    .string()
    .max(max * 4)
    .transform((text) => text.trim())
    .pipe(
      z
        .string()
        .max(max, message)
        // eslint-disable-next-line no-control-regex -- refuses control characters
        .regex(/^[^\x00-\x1f\x7f]*$/, message),
    )
    .transform((text) => text || null);
}

/** Longest Git name or email kept, in characters. */
export const MAX_GIT_FIELD_CHARS = 200;

/** A GitHub account name: letters, digits and single dashes, at most 39. */
export const GITHUB_LOGIN =
  /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

/**
 * How an identity works with Git and GitHub, each null to keep what the
 * computer has:
 * - `name` and `email`: the Git author of its runs' commits;
 * - `github`: the GitHub account its runs push and open pull requests as,
 *   signed in with `gh` in a folder of the identity's own;
 * - `sshKey`: the SSH key file its runs push with over SSH.
 * Never a token: GitHub's stays where `gh` keeps it.
 */
export const IdentityGit = z.object({
  name: z.string().min(1).max(MAX_GIT_FIELD_CHARS).nullable(),
  email: z.string().min(1).max(MAX_GIT_FIELD_CHARS).nullable(),
  github: z.string().regex(GITHUB_LOGIN).nullable(),
  sshKey: z.string().min(1).max(4096).nullable(),
});
export type IdentityGit = z.infer<typeof IdentityGit>;

/** Nothing set: the computer's own Git and GitHub, as before identities. */
export const NO_GIT: IdentityGit = {
  name: null,
  email: null,
  github: null,
  sshKey: null,
};

/** What the user typed for an identity's Git and GitHub; empty clears. */
export const IdentityGitInput = z.object({
  name: oneLine(MAX_GIT_FIELD_CHARS, 'Keep the name on one line').optional(),
  email: oneLine(MAX_GIT_FIELD_CHARS, 'Keep the email on one line')
    .refine(
      (email) => email === null || /^[^\s<>@]+@[^\s<>@]+$/.test(email),
      'That is not an email address',
    )
    .optional(),
  github: oneLine(39, 'That is not a GitHub account name')
    .transform((login) => login?.replace(/^@/, '') ?? null)
    .refine(
      (login) => login === null || GITHUB_LOGIN.test(login),
      'That is not a GitHub account name',
    )
    .optional(),
  sshKey: oneLine(4096, 'Keep the path on one line')
    .refine(
      (path) =>
        path === null || /^(?:\/|~[\\/]|[A-Za-z]:[\\/]|\\\\)/.test(path),
      'Give the key file’s full path',
    )
    .optional(),
});
export type IdentityGitInput = z.input<typeof IdentityGitInput>;

export const Identity = z.object({
  id: IdentityId,
  name: z.string().min(1).max(MAX_IDENTITY_NAME_CHARS),
  connections: IdentityConnections,
  git: IdentityGit,
  /**
   * The browser profile its runs' agents open tabs in; null follows
   * Settings › Browser. A profile deleted since means the same.
   */
  browserProfile: BrowserProfileId.nullable(),
});
export type Identity = z.infer<typeof Identity>;

/**
 * A GitHub sign-in Ariadne runs for an identity, as a connection's: the
 * page to open, what `gh` printed (its one-time code) and how it ended.
 */
export const GitHubSignIn = SignInProgress.extend({ id: IdentityId });
export type GitHubSignIn = z.infer<typeof GitHubSignIn>;

/**
 * The identity a project could work as, going by a linked folder's GitHub
 * owner: an account or organisation that identity has pushed to before.
 */
export const IdentitySuggestion = z.object({
  identityId: IdentityId,
  /** The GitHub account or organisation the folder's `origin` is under. */
  owner: z.string().regex(GITHUB_LOGIN),
});
export type IdentitySuggestion = z.infer<typeof IdentitySuggestion>;

/** Every identity, oldest first, and which one is the default. */
export const IdentitySetup = z.object({
  identities: z.array(Identity).max(MAX_IDENTITIES),
  defaultId: IdentityId,
});
export type IdentitySetup = z.infer<typeof IdentitySetup>;

/**
 * The connection `identity` runs `harness` on: its pick for a tool that can
 * have several, the tool's own for the others.
 */
export function identityConnection(
  identity: Pick<Identity, 'connections'>,
  harness: RunHarness,
): ConnectionId {
  const parsed = FolderHarness.safeParse(harness);
  return parsed.success ? identity.connections[parsed.data] : harness;
}

/**
 * The identity a project works as: its own pick, or the default one when it
 * has none or its pick is gone.
 */
export function projectIdentity(
  setup: IdentitySetup,
  identityId: string | null,
): Identity | undefined {
  const find = (id: string | null) =>
    setup.identities.find((identity) => identity.id === id);
  return find(identityId) ?? find(setup.defaultId);
}

export const IdentityMethods = {
  /** Every identity, and which one is the default. */
  'identities.list': { params: NoParams, result: IdentitySetup },
  /** Adds an identity, on each tool's own connection unless given others. */
  'identities.add': {
    params: z.object({
      name: IdentityName,
      connections: IdentityConnections.optional(),
    }),
    result: IdentitySetup,
  },
  /**
   * Renames an identity or changes its connections. Runs already started
   * keep what they started with; the next one uses the change.
   */
  'identities.update': {
    params: z.object({
      id: IdentityId,
      name: IdentityName.optional(),
      connections: IdentityConnections.optional(),
      /** Git and GitHub fields to change; those left out stay. */
      git: IdentityGitInput.optional(),
      /** Where its agents browse; null follows Settings › Browser. */
      browserProfile: BrowserProfileId.nullable().optional(),
    }),
    result: IdentitySetup,
  },
  /**
   * The identity project `projectId` could work as, going by its linked
   * folders' GitHub owners, or null. Only an identity other than the one
   * the project works as now, and only when one identity alone has pushed
   * to that owner. The app asks; it never switches on its own.
   */
  'identities.suggest': {
    // A project's id (`ProjectId`); projects.ts imports this file.
    params: z.object({ projectId: z.uuid() }),
    result: IdentitySuggestion.nullable(),
  },
  /** Makes an identity the default. */
  'identities.setDefault': {
    params: z.object({ id: IdentityId }),
    result: IdentitySetup,
  },
  /**
   * Deletes an identity. The default can't be deleted, nor one a run is
   * working, waiting or queued under; projects that used it move to the
   * default.
   */
  'identities.remove': {
    params: z.object({ id: IdentityId }),
    result: IdentitySetup,
  },
  /**
   * Starts GitHub's own browser sign-in (`gh auth login --web`) in the
   * identity's own `gh` folder and answers at once; how it goes comes as
   * `identities.gitHubSignIn` events. Once signed in, the account must be
   * the identity's GitHub account (or becomes it, when it names none).
   */
  'identities.gitHubSignIn': {
    params: z.object({ id: IdentityId }),
    result: GitHubSignIn,
  },
  /** Stops a running GitHub sign-in; nothing when none runs. */
  'identities.gitHubSignInStop': {
    params: z.object({ id: IdentityId }),
    result: z.null(),
  },
  /** Signs the identity's GitHub account out of its `gh` folder. */
  'identities.gitHubSignOut': {
    params: z.object({ id: IdentityId }),
    result: z.null(),
  },
} as const;

/** Events the host pushes about identities. */
export const IdentityEvents = [
  /** An identity was added, changed or deleted; carries them all. */
  z.object({
    type: z.literal('event'),
    event: z.literal('identities.changed'),
    data: IdentitySetup,
  }),
  /** A GitHub sign-in moved on: a page to open, output, its end. */
  z.object({
    type: z.literal('event'),
    event: z.literal('identities.gitHubSignIn'),
    data: GitHubSignIn,
  }),
] as const;
