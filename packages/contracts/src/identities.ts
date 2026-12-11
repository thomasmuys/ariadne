import { z } from 'zod';
import {
  connectionHarness,
  ConnectionId,
  FolderHarness,
  type RunHarness,
} from './connection-ids.ts';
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

export const Identity = z.object({
  id: IdentityId,
  name: z.string().min(1).max(MAX_IDENTITY_NAME_CHARS),
  connections: IdentityConnections,
});
export type Identity = z.infer<typeof Identity>;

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
    }),
    result: IdentitySetup,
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
} as const;

/** Events the host pushes about identities. */
export const IdentityEvents = [
  /** An identity was added, changed or deleted; carries them all. */
  z.object({
    type: z.literal('event'),
    event: z.literal('identities.changed'),
    data: IdentitySetup,
  }),
] as const;
