import { fetchAsset, readCapped, type Fetch } from './good-installer.ts';

/** The changelog is a few hundred KB at most; refuse anything far larger. */
const MAX_CHANGELOG_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

/**
 * The changelog published with build `version`'s release (`changelog.json`,
 * attached by the Windows build since #618), read without a token. Resolves
 * to the parsed JSON for the window to check, or undefined when the release
 * or its file is missing. Throws when the network fails.
 */
export async function fetchReleaseChangelog(options: {
  version: unknown;
  owner: string;
  repo: string;
  fetch: Fetch;
}): Promise<unknown> {
  const { version, owner, repo } = options;
  const build =
    typeof version === 'string'
      ? /^0\.1\.(\d{1,9})$/.exec(version)?.[1]
      : undefined;
  if (!build) return undefined;
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const fetch: Fetch = (url, init) => options.fetch(url, { ...init, signal });
  const response = await fetchAsset(
    fetch,
    `https://github.com/${owner}/${repo}/releases/download/build-${build}/changelog.json`,
    { accept: 'application/octet-stream' },
  );
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  return JSON.parse(await readCapped(response, MAX_CHANGELOG_BYTES)) as unknown;
}
