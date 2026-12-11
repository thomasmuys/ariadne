import type { GitHubSignIn, IdentitySetup } from '@ariadne/contracts';
import { mkdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { runSignOut } from '../ai/sign-ins.ts';
import type { Env } from '../ai/sign-in-folder.ts';
import { SignInRunner } from '../ai/sign-in-runner.ts';
import { findProgram, gitEnv } from '../git.ts';
import { gitHubLogin } from '../github.ts';
import { RpcError } from '../rpc.ts';
import { GITHUB_LEFT_OUT, gitHubFolder } from './git-as.ts';
import type { IdentityStore } from './store.ts';

/**
 * Signing an identity in and out of GitHub from Settings, with GitHub's own
 * CLI in the identity's own `gh` folder (`GH_CONFIG_DIR`): `gh auth login
 * --web` prints a one-time code and the page to enter it on, then waits for
 * the browser. `gh` keeps the token in the OS keyring (or, without one, in
 * that folder); Ariadne reads none. Once signed in, `gh api user` must
 * answer the identity's account, which a sign-in fills in when it names
 * none.
 */

const SIGN_IN_ARGS = [
  'auth',
  'login',
  '--web',
  '--hostname',
  'github.com',
  '--git-protocol',
  'https',
  '--skip-ssh-key',
];

export interface GitHubSignInsOptions {
  store: IdentityStore;
  /** Where the `gh` folders go; none for a workspace in memory. */
  dataFolder: string | undefined;
  /** Gets every change to a running sign-in. */
  emit: (signIn: GitHubSignIn) => void;
  /** Told when a sign-in filled in an identity's GitHub account. */
  changed: (setup: IdentitySetup) => void;
  /** Finds `gh`: the real one, or a stand-in in tests. */
  gh?: () => Promise<string | undefined>;
  timeoutMs?: number;
}

export class GitHubSignIns {
  readonly #options: GitHubSignInsOptions;
  readonly #runner: SignInRunner<string>;

  constructor(options: GitHubSignInsOptions) {
    this.#options = options;
    this.#runner = new SignInRunner({
      emit: options.emit,
      timeoutMs: options.timeoutMs,
    });
  }

  /** Starts identity `id`'s GitHub sign-in, or answers with the one running. */
  async start(id: string): Promise<GitHubSignIn> {
    const running = this.#runner.current(id);
    if (running) return running;
    const { store } = this.#options;
    if (!store.has(id))
      throw new RpcError('bad_request', 'That identity was deleted');
    const folder = this.#folder(id);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const path = await this.#gh();
    const env = gitEnv(gitHubOverlay(folder));
    return (
      this.#runner.current(id) ??
      this.#runner.start(id, {
        name: 'GitHub CLI',
        path,
        args: SIGN_IN_ARGS,
        env,
        takesCode: false,
        verify: () => this.#verify(id, folder),
      })
    );
  }

  /** Stops identity `id`'s running sign-in, if one runs. */
  stop(id: string): void {
    this.#runner.stop(id);
  }

  /**
   * Signs identity `id` out of GitHub in its `gh` folder, with `gh`'s own
   * command. Nothing to do when it never signed in here.
   */
  async signOut(id: string): Promise<void> {
    this.stop(id);
    if (!this.#options.store.has(id))
      throw new RpcError('bad_request', 'That identity was deleted');
    const folder = this.#folder(id);
    if (!(await exists(folder))) return;
    const failure = await this.#signOutAll(
      folder,
      this.#options.store.resolve(id).git.github,
    );
    if (failure)
      throw new RpcError(
        'bad_request',
        `GitHub CLI could not sign out: ${failure}`,
      );
  }

  /**
   * Signs out every account the folder may hold: the one `gh` is signed
   * in as now and the identity's, which differ once the user changed the
   * field after signing in. Answers why one failed, if one did.
   */
  async #signOutAll(
    folder: string,
    stored: string | null,
  ): Promise<string | undefined> {
    const active = await gitHubLogin(
      tmpdir(),
      gitHubOverlay(folder),
      await this.#gh(),
    ).catch(() => undefined);
    const logins = [
      ...new Set([active, stored].filter((login) => login != null)),
    ];
    for (const login of logins.length > 0 ? logins : [null]) {
      const failure = await this.#logout(folder, login);
      if (failure && !/not logged in/i.test(failure)) return failure;
    }
    return undefined;
  }

  /**
   * Forgets a deleted identity's GitHub: signs it out (so the keyring
   * keeps no token for it) and deletes its `gh` folder.
   */
  async forget(id: string, login: string | null): Promise<void> {
    this.stop(id);
    if (this.#options.dataFolder === undefined) return;
    const folder = this.#folder(id);
    if (!(await exists(folder))) return;
    await this.#signOutAll(folder, login).catch(() => undefined);
    await rm(folder, { recursive: true, force: true });
  }

  /** Stops every running sign-in: the host is closing. */
  close(): void {
    this.#runner.close();
  }

  /**
   * After `gh` says it signed in: the account must be the identity's.
   * One that names none takes it; a different one is signed out again.
   */
  async #verify(id: string, folder: string): Promise<string | undefined> {
    const login = await gitHubLogin(
      tmpdir(),
      gitHubOverlay(folder),
      await this.#gh(),
    );
    const { store, changed } = this.#options;
    if (!store.has(id)) return 'That identity was deleted meanwhile.';
    const identity = store.resolve(id);
    const wanted = identity.git.github;
    if (wanted === null) {
      changed(store.update(id, { git: { github: login } }));
      return undefined;
    }
    if (wanted.toLowerCase() === login.toLowerCase()) return undefined;
    await this.#logout(folder, login).catch(() => undefined);
    return `That signed in as ${login}, but ${identity.name} works as ${wanted}. Sign in again as ${wanted}, or change its GitHub account first.`;
  }

  /** Runs `gh auth logout` in `folder`; answers why it failed, if it did. */
  async #logout(
    folder: string,
    login: string | null,
  ): Promise<string | undefined> {
    return runSignOut(
      await this.#gh(),
      [
        'auth',
        'logout',
        '--hostname',
        'github.com',
        ...(login ? ['--user', login] : []),
      ],
      gitEnv(gitHubOverlay(folder)),
    );
  }

  async #gh(): Promise<string> {
    const path = await (this.#options.gh ?? (() => findProgram('gh')))();
    if (!path)
      throw new RpcError(
        'bad_request',
        'Signing in to GitHub needs the GitHub CLI (`gh`). Install it, then try again.',
      );
    return path;
  }

  #folder(id: string): string {
    if (this.#options.dataFolder === undefined)
      throw new RpcError(
        'bad_request',
        'This workspace has no data folder to keep a GitHub sign-in in.',
      );
    return gitHubFolder(this.#options.dataFolder, id);
  }
}

/**
 * What `gh` sets over its environment for an identity's folder: no token
 * or folder the host inherited can win over it.
 */
function gitHubOverlay(folder: string): Env {
  const overlay: Env = {};
  for (const key of Object.keys(process.env))
    if (GITHUB_LEFT_OUT.test(key)) overlay[key] = undefined;
  overlay['GH_CONFIG_DIR'] = folder;
  return overlay;
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}
