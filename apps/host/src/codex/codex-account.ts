import { tmpdir } from 'node:os';
import { accountPart, planName } from '../account-text.ts';
import { LineRpc } from '../line-rpc.ts';
import {
  CODEX_RPC,
  initializeCodex,
  type CodexAccess,
  type CodexAccount,
} from './codex.ts';

/**
 * Asking the installed Codex how it is signed in, without starting a
 * thread: `codex app-server` answers `initialize` and `account/read` from
 * its saved login, so this costs no usage.
 */

/** Longest the check may take; Codex reads its login from disk. */
const ACCOUNT_TIMEOUT_MS = 15_000;

/** What `account/read` says, as far as Settings shows it. */
export type CodexSignIn =
  | {
      /** The `account/read` answer, for `codexSignInProblem`. */
      read: CodexAccount;
      /** The account and plan, such as `ada@example.com · Plus plan`. */
      account: string | undefined;
    }
  | { error: string };

/** The account and plan in an `account/read` answer, when it names them. */
export function codexAccountText(account: unknown): string | undefined {
  if (typeof account !== 'object' || account === null) return undefined;
  const { email, planType } = account as Record<string, unknown>;
  const parts = [
    accountPart(typeof email === 'string' ? email : undefined),
    planName(typeof planType === 'string' ? planType : undefined),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

/** Starts Codex at `path`, reads its account, and stops it. */
export async function readCodexSignIn(
  codex: Pick<CodexAccess, 'spawn' | 'env'>,
  path: string,
  timeoutMs = ACCOUNT_TIMEOUT_MS,
): Promise<CodexSignIn> {
  const channel = codex.spawn(path, { cwd: tmpdir(), env: codex.env });
  const server = new LineRpc(
    channel,
    {
      notification: () => {},
      request: () => Promise.reject(new Error('Not supported by the check')),
      broken: () => channel.kill(),
    },
    CODEX_RPC,
  );
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      (async () => {
        await initializeCodex(server);
        const read = await server.request<CodexAccount>('account/read', {
          refreshToken: false,
        });
        return { read, account: codexAccountText(read.account) };
      })(),
      channel.exited.then(({ code }) => ({
        error: `Codex stopped${code === null ? '' : ` with code ${code}`} before it said how it is signed in.`,
      })),
      new Promise<CodexSignIn>((resolve) => {
        timer = setTimeout(
          () => resolve({ error: 'Codex did not answer in time.' }),
          timeoutMs,
        );
      }),
    ]);
  } catch (error) {
    return {
      error: `Codex could not say how it is signed in: ${error instanceof Error ? error.message : String(error)}`,
    };
  } finally {
    clearTimeout(timer);
    channel.kill();
  }
}
