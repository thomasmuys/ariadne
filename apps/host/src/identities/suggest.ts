import {
  GITHUB_LOGIN,
  projectIdentity,
  type IdentitySetup,
  type IdentitySuggestion,
} from '@ariadne/contracts';
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { githubRepositoryOf } from '../code-links.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { agentRuns } from '../db/schema.ts';
import { originUrl } from '../git.ts';

/**
 * Which identity a project could work as, going by where its linked
 * folders' repositories live on GitHub. An identity "knows" an owner (an
 * account or organisation) when it is its own GitHub account, or when one
 * of its runs opened a pull request there. Ariadne only suggests: the user
 * picks.
 */

/** Pull requests looked at per identity: plenty to know its owners. */
const MAX_PULL_REQUESTS = 500;

/** The account or organisation a GitHub pull request's address is under. */
export function pullRequestOwner(url: string): string | undefined {
  const owner = /^https:\/\/github\.com\/([^/]+)\/[^/]+\/pull\/\d+/.exec(
    url.slice(0, 500),
  )?.[1];
  return owner && GITHUB_LOGIN.test(owner) ? owner : undefined;
}

/**
 * The suggestion for a project whose folders are under `owners` (in the
 * folders' order), given the owners each identity knows. Only an identity
 * other than `current`, and only when it alone knows the owner; an owner
 * the current identity knows too says the project is already right.
 */
export function pickSuggestion({
  owners,
  known,
  current,
}: {
  owners: readonly string[];
  /** Each identity's id, and the owners it knows. */
  known: ReadonlyMap<string, readonly string[]>;
  current: string | undefined;
}): IdentitySuggestion | null {
  for (const owner of owners) {
    const key = owner.toLowerCase();
    // GitHub names are the same in any case.
    const knowing = [...known].flatMap(([id, names]) =>
      names.some((name) => name.toLowerCase() === key) ? [id] : [],
    );
    const [only] = knowing;
    if (knowing.length === 1 && only !== undefined && only !== current)
      return { identityId: only, owner };
  }
  return null;
}

/** What `suggestIdentity` reads. */
export interface SuggestSources {
  db: WorkspaceDb;
  identities: () => IdentitySetup;
  /** The project's identity pick and linked folders. */
  project: (id: string) => { identityId: string | null; folders: string[] };
  /** Where a folder's `origin` points; tests stand in for Git. */
  originOf?: (folder: string) => Promise<string | undefined>;
}

/** The identity project `projectId` could work as, or null. */
export async function suggestIdentity(
  sources: SuggestSources,
  projectId: string,
): Promise<IdentitySuggestion | null> {
  const { identityId, folders } = sources.project(projectId);
  const setup = sources.identities();
  if (setup.identities.length < 2) return null;
  // A folder that is gone, or not a repository, has no `origin`.
  const originOf = sources.originOf ?? originUrl;
  const remotes = await Promise.all(folders.map((folder) => originOf(folder)));
  const owners = remotes.flatMap((remote) => {
    const repository = remote ? githubRepositoryOf(remote) : undefined;
    return repository ? [repository.split('/')[0]!] : [];
  });
  if (owners.length === 0) return null;
  const known = new Map(
    setup.identities.map((identity) => [
      identity.id,
      [
        ...(identity.git.github ? [identity.git.github] : []),
        ...pullRequestOwners(sources.db, identity.id),
      ],
    ]),
  );
  return pickSuggestion({
    owners,
    known,
    current: projectIdentity(setup, identityId)?.id,
  });
}

/** Where the identity's runs opened pull requests, each owner once. */
function pullRequestOwners(db: WorkspaceDb, identityId: string): string[] {
  const rows = db
    .select({ url: agentRuns.pullRequestUrl })
    .from(agentRuns)
    .where(
      and(
        eq(agentRuns.identityId, identityId),
        isNotNull(agentRuns.pullRequestUrl),
      ),
    )
    // The newest, where an identity works now.
    .orderBy(desc(agentRuns.createdAt))
    .limit(MAX_PULL_REQUESTS)
    .all();
  const owners = rows.flatMap(({ url }) => {
    const owner = url ? pullRequestOwner(url) : undefined;
    return owner ? [owner] : [];
  });
  return [...new Set(owners)];
}
