import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  findFirst,
  joinFor,
  onPath,
  runnableFile,
  type ProgramSearch,
} from '../installed-program.ts';

/**
 * Finding the Codex program a run starts. Runs use the user's own installed
 * `codex`, signed in with `codex login` on their ChatGPT plan. Ariadne never
 * ships or signs in to Codex itself.
 */

/** What a run says when no Codex is found. */
export const NO_CODEX_TEXT =
  'Codex is not installed on this computer. Install it (https://developers.openai.com/codex/cli), sign in once with `codex login` in a terminal, then reply to try again.';

/** The folder name npm's Codex package keeps its native program under. */
const TRIPLES: Record<string, string> = {
  'linux-x64': 'x86_64-unknown-linux-musl',
  'linux-arm64': 'aarch64-unknown-linux-musl',
  'darwin-x64': 'x86_64-apple-darwin',
  'darwin-arm64': 'aarch64-apple-darwin',
  'win32-x64': 'x86_64-pc-windows-msvc',
  'win32-arm64': 'aarch64-pc-windows-msvc',
};

/** Places an installed Codex can be, best first. */
export function codexCandidates(search: ProgramSearch): string[] {
  const { platform, env, home } = search;
  const joinPath = joinFor(platform);
  const exe = platform === 'win32' ? 'codex.exe' : 'codex';
  const candidates = onPath(search, 'codex');
  candidates.push(joinPath(home, '.local', 'bin', exe));
  if (platform === 'win32') {
    // Where OpenAI's installer script puts it.
    const localAppData = env['LOCALAPPDATA'];
    if (localAppData)
      candidates.push(
        joinPath(localAppData, 'Programs', 'OpenAI', 'Codex', 'bin', exe),
      );
    // npm's `codex.cmd` needs a shell; start its native program instead.
    const appData = env['APPDATA'];
    if (appData)
      candidates.push(
        joinPath(
          appData,
          'npm',
          'node_modules',
          '@openai',
          'codex',
          'bin',
          'codex.js',
        ),
      );
  } else if (platform === 'darwin') {
    candidates.push('/opt/homebrew/bin/codex', '/usr/local/bin/codex');
  } else {
    candidates.push('/usr/local/bin/codex', '/usr/bin/codex');
  }
  return [...new Set(candidates)];
}

/**
 * The native program inside npm's Codex package, given its `bin/codex.js`.
 * The script needs a `node` that an app's short PATH may lack.
 */
export async function nativeCodex(
  script: string,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): Promise<string | undefined> {
  const triple = TRIPLES[`${platform}-${arch}`];
  if (!triple) return undefined;
  const exe = platform === 'win32' ? 'codex.exe' : 'codex';
  const vendors: string[] = [];
  try {
    const require = createRequire(script);
    const manifest = require.resolve(
      `@openai/codex-${platform}-${arch}/package.json`,
    );
    vendors.push(join(dirname(manifest), 'vendor'));
  } catch {
    // Older packages keep it in their own `vendor` folder.
  }
  vendors.push(join(dirname(script), '..', 'vendor'));
  for (const vendor of vendors) {
    const found = await runnableFile(join(vendor, triple, 'bin', exe));
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The program to start for a candidate, if it is one. */
async function resolveCandidate(
  candidate: string,
): Promise<string | undefined> {
  const real = await runnableFile(candidate);
  if (real === undefined) return undefined;
  if (/[\\/]@openai[\\/]codex[\\/]bin[\\/]codex\.js$/i.test(real))
    return nativeCodex(real);
  return /\.[cm]?js$/i.test(real) ? undefined : candidate;
}

/** The Codex to start, or undefined when none is installed. */
export function findCodex(
  search: Partial<ProgramSearch> & {
    resolve?: (candidate: string) => Promise<string | undefined>;
  } = {},
): Promise<string | undefined> {
  const full = {
    platform: process.platform,
    env: process.env,
    home: homedir(),
    resolve: resolveCandidate,
    ...search,
  };
  return findFirst(codexCandidates(full), full.resolve);
}
