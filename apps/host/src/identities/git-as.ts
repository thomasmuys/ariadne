import {
  IdentityGit,
  IdentityId,
  type Identity,
  type IdentityGit as Git,
} from '@ariadne/contracts';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { Env } from '../ai/sign-in-folder.ts';
import { knownProgram } from '../git.ts';
import type { PushAs } from '../github.ts';

/**
 * Git and GitHub per identity. Everything is set per run, in the
 * environment of that run's processes only (the agent's own commits and
 * `gh` calls included), never in the user's own files, so runs under two
 * identities work side by side:
 * - the author through `GIT_CONFIG_COUNT`/`KEY_n`/`VALUE_n` (`user.name`,
 *   `user.email`), which win over every config file;
 * - an SSH key through `core.sshCommand`;
 * - GitHub through a `gh` folder of the identity's own (`GH_CONFIG_DIR`,
 *   `github/<identity id>` in Ariadne's data folder), whose sign-in `gh`
 *   keeps in the OS keyring, and `gh auth git-credential` as the only
 *   credential helper for github.com, so Git over HTTPS pushes as the same
 *   account. See DECISIONS.md (2026-12-11).
 * Inherited variables that would win over these are left out.
 */

/**
 * What a run's Git work is done as: its identity's Git and GitHub when the
 * run first started, kept as JSON with the run.
 */
export const GitAs = IdentityGit.extend({
  identityId: IdentityId,
  identityName: z.string(),
  /** Whether it was the default identity, which may keep the computer's. */
  isDefault: z.boolean(),
});
export type GitAs = z.infer<typeof GitAs>;

export function gitAsOf(identity: Identity, isDefault: boolean): GitAs {
  return {
    ...identity.git,
    identityId: identity.id,
    identityName: identity.name,
    isDefault,
  };
}

/** A run's stored `GitAs`; undefined for one from before, or unreadable. */
export function readGitAs(json: string | null): GitAs | undefined {
  if (json === null) return undefined;
  try {
    const parsed = GitAs.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** Whether an identity sets any of its Git and GitHub. */
function setsAny({ name, email, github, sshKey }: Git): boolean {
  return [name, email, github, sshKey].some((value) => value !== null);
}

/**
 * Whether GitHub is kept to the identity's own `gh` folder: when it names
 * an account, and always for an identity other than the default, so its
 * runs never push as the computer's account without saying so.
 */
export function ownsGitHub(as: GitAs): boolean {
  return as.github !== null || !as.isDefault;
}

/** The folder `gh` keeps an identity's GitHub sign-in in. */
export function gitHubFolder(dataFolder: string, identityId: string): string {
  return join(dataFolder, 'github', identityId);
}

/** Inherited variables that would win over an identity's Git settings. */
const CONFIG_LEFT_OUT = /^GIT_CONFIG_(?:COUNT|PARAMETERS|KEY_\d+|VALUE_\d+)$/i;
/** ...over its author's name and email, which beat `user.*`. */
const AUTHOR_LEFT_OUT = /^(?:GIT_(?:AUTHOR|COMMITTER)_(?:NAME|EMAIL)|EMAIL)$/i;
/** ...over its SSH key: Git reads these before `core.sshCommand`. */
const SSH_LEFT_OUT = /^GIT_SSH(?:_COMMAND|_VARIANT)?$/i;
/** Inherited variables that would win over an identity's `gh` folder. */
export const GITHUB_LEFT_OUT =
  /^(?:GH_TOKEN|GITHUB_TOKEN|GH_ENTERPRISE_TOKEN|GITHUB_ENTERPRISE_TOKEN|GH_HOST|GH_CONFIG_DIR)$/i;

/** Whether an inherited variable would win over what `as` sets. */
function leftOut(key: string, as: GitAs, github: boolean): boolean {
  if (CONFIG_LEFT_OUT.test(key)) return true;
  if (AUTHOR_LEFT_OUT.test(key)) return as.name !== null || as.email !== null;
  if (SSH_LEFT_OUT.test(key)) return as.sshKey !== null;
  return github && GITHUB_LEFT_OUT.test(key);
}

/** `text` as one word for the POSIX shell Git runs commands in. */
function shellWord(text: string, platform: NodeJS.Platform): string {
  // Git for Windows runs these through its own sh, which reads `/` best.
  const path = platform === 'win32' ? text.replaceAll('\\', '/') : text;
  return `'${path.replaceAll("'", `'\\''`)}'`;
}

/** A path the user typed, with a leading `~` as their home folder. */
function expandHome(path: string): string {
  return /^~[\\/]/.test(path) ? join(homedir(), path.slice(2)) : path;
}

export interface GitAsEnvOptions {
  /** The identity's `gh` folder; none for a workspace in memory. */
  gitHubFolder: string | undefined;
  /** The environment the run would get otherwise. */
  inherited: Env;
  /** `gh`'s full path, when known; the app's PATH may not have it. */
  gh?: string | undefined;
  platform?: NodeJS.Platform;
}

/**
 * What a run working as `as` sets over its processes' environment. Nothing
 * for a default identity that sets nothing, so a user who added no
 * identity sees no change. Spread it last: `{ ...env, ...overlay }`.
 */
export function gitAsEnv(
  as: GitAs,
  {
    gitHubFolder: folder,
    inherited,
    gh = knownProgram('gh'),
    platform = process.platform,
  }: GitAsEnvOptions,
): Env {
  const github = ownsGitHub(as);
  if (!github && !setsAny(as)) return {};
  const env: Env = {};
  for (const key of Object.keys(inherited))
    if (leftOut(key, as, github)) env[key] = undefined;
  const config = gitConfig(as, github, gh ?? 'gh', platform);
  if (github && folder !== undefined) env['GH_CONFIG_DIR'] = folder;
  env['GIT_CONFIG_COUNT'] = String(config.length);
  config.forEach(([key, value], index) => {
    env[`GIT_CONFIG_KEY_${index}`] = key;
    env[`GIT_CONFIG_VALUE_${index}`] = value;
  });
  return env;
}

/** The Git settings a run working as `as` gets, in order. */
function gitConfig(
  as: GitAs,
  github: boolean,
  gh: string,
  platform: NodeJS.Platform,
): [string, string][] {
  const config: [string, string][] = [];
  if (as.name !== null) config.push(['user.name', as.name]);
  if (as.email !== null) config.push(['user.email', as.email]);
  if (as.sshKey !== null)
    config.push([
      'core.sshCommand',
      `ssh -i ${shellWord(expandHome(as.sshKey), platform)} -o IdentitiesOnly=yes`,
    ]);
  if (!github) return config;
  // An empty helper clears the user's own, so only the identity's account
  // answers for github.com.
  config.push(
    ['credential.https://github.com.helper', ''],
    [
      'credential.https://github.com.helper',
      `!${shellWord(gh, platform)} auth git-credential`,
    ],
  );
  if (as.github !== null)
    config.push(['credential.https://github.com.username', as.github]);
  return config;
}

/**
 * How a run working as `as` pushes and opens its pull request: with its
 * environment, checked against its GitHub account first. An identity other
 * than the default that names no GitHub account can't push, rather than
 * push as the computer's account.
 */
export function pushAs(as: GitAs | undefined, overlay: Env): PushAs {
  if (!as) return { overlay, github: null };
  return {
    overlay,
    github: as.github,
    refusal:
      as.github === null && ownsGitHub(as)
        ? `${as.identityName} has no GitHub account. Add one in Settings › Identities and sign in, or keep the branch instead.`
        : undefined,
  };
}

/** What the run's details show: its Git author and GitHub account. */
export function shownGit(
  as: GitAs | undefined,
): { author: string | null; github: string | null } | null {
  if (!as || (as.name === null && as.email === null && as.github === null))
    return null;
  const author =
    as.name === null && as.email === null
      ? null
      : [as.name, as.email === null ? null : `<${as.email}>`]
          .filter((part) => part !== null)
          .join(' ');
  return { author, github: as.github };
}
