import { readCodexRateLimits } from '../codex/codex-account.ts';
import type { CodexAccess } from '../codex/codex.ts';
import { connectionEnv, type ConnectionFinder } from '../ai/sign-in-folder.ts';
import { codexLimits } from './limit-reports.ts';
import type { LimitStore } from './limits.ts';

/** Least time between two reads of one account's windows. */
const READ_EVERY_MS = 60_000;

export interface CodexLimitReaderOptions {
  codex: Pick<CodexAccess, 'path' | 'spawn' | 'env'>;
  /** Where the user's added connections are, to sign in as each. */
  connections: ConnectionFinder & { list(): { id: string; harness: string }[] };
  limits: Pick<LimitStore, 'report' | 'setProblem'>;
  now?: () => number;
}

/**
 * Asks the installed Codex how much of each ChatGPT account's windows is
 * used (`account/rateLimits/read`), when the Usage view's Limits tab
 * opens: Codex reports them during a run too, but not between runs. One
 * account at a time, at most once a minute each; nothing when Codex isn't
 * installed.
 */
export class CodexLimitReader {
  readonly #options: CodexLimitReaderOptions;
  readonly #now: () => number;
  readonly #readAt = new Map<string, number>();
  #reading: Promise<void> | undefined;
  #closed = false;

  constructor(options: CodexLimitReaderOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /** Reads every Codex account's windows that weren't read lately. */
  refresh(): Promise<void> {
    this.#reading ??= this.#readAll()
      .catch((error: unknown) => {
        console.error('[usage] could not read Codex limits', error);
      })
      .finally(() => {
        this.#reading = undefined;
      });
    return this.#reading;
  }

  async #readAll(): Promise<void> {
    const { codex, connections } = this.#options;
    const path = await codex.path();
    if (!path) return;
    const accounts = [
      'codex',
      ...connections
        .list()
        .filter((connection) => connection.harness === 'codex')
        .map((connection) => connection.id),
    ];
    for (const account of accounts) {
      if (this.#closed) return;
      const last = this.#readAt.get(account);
      if (last !== undefined && this.#now() - last < READ_EVERY_MS) continue;
      this.#readAt.set(account, this.#now());
      await this.#read(path, account);
    }
  }

  async #read(path: string, account: string): Promise<void> {
    const { codex, connections, limits } = this.#options;
    const overlay = connectionEnv(connections, account);
    if (!overlay) return;
    try {
      const answer = await readCodexRateLimits(
        { spawn: codex.spawn, env: { ...codex.env, ...overlay } },
        path,
      );
      if (this.#closed) return;
      if ('error' in answer) limits.setProblem('codex', account, answer.error);
      else
        limits.report({ tool: 'codex', account }, codexLimits(answer.limits));
    } catch (error) {
      console.error('[usage] could not read Codex limits', error);
    }
  }

  /** Stops reading; waits for a read under way to end. */
  async close(): Promise<void> {
    this.#closed = true;
    await this.#reading;
  }
}
