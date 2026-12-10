import { SmtpServer } from '@ariadne/contracts';
import { z } from 'zod';
import {
  MICROSOFT,
  MICROSOFT_CLIENT_ID,
  authorizeUrl,
  pkce,
  requestTokens,
  type Fetch,
  type MicrosoftConfig,
  type MicrosoftTokens,
} from './oauth.ts';
import { awaitRedirect } from './redirect.ts';

/** A Microsoft account's sign-in: Microsoft itself, or a stand-in in tests. */
export interface MicrosoftAuth {
  /** Where the account's mail is read and sent from. */
  readonly servers: Pick<MicrosoftConfig, 'imap' | 'smtp'>;
  /** Signs in through the browser; the tokens carry the mail address. */
  signIn(signal: AbortSignal): Promise<MicrosoftTokens & { user: string }>;
  /** A fresh access token (and usually a new refresh token). */
  refresh(refreshToken: string): Promise<MicrosoftTokens>;
}

const LOOPBACK = /^(127\.0\.0\.1|localhost)$/;

/** A stand-in's server: on this computer only. */
const LocalServer = SmtpServer.refine(({ host }) => LOOPBACK.test(host));

/** `ARIADNE_MICROSOFT_STAND_IN`: a stand-in sign-in and mail servers. */
const StandIn = z.object({
  clientId: z.string().min(1),
  authority: z.url({ protocol: /^http$/, hostname: LOOPBACK }),
  imap: LocalServer,
  smtp: LocalServer,
});

/**
 * Microsoft's sign-in with Ariadne's client id, or undefined while it has
 * none. An end-to-end run points it at a stand-in on this computer with
 * `ARIADNE_MICROSOFT_STAND_IN` (JSON of a `MicrosoftConfig`), which is
 * read once and removed so child processes don't inherit it.
 */
export function microsoftConfig(
  env: NodeJS.ProcessEnv,
  clientId = MICROSOFT_CLIENT_ID,
): MicrosoftConfig | undefined {
  const standIn = env.ARIADNE_MICROSOFT_STAND_IN;
  delete env.ARIADNE_MICROSOFT_STAND_IN;
  if (standIn !== undefined) {
    let json: unknown;
    try {
      json = JSON.parse(standIn);
    } catch {
      // Not JSON: treated like any other unusable stand-in below.
    }
    const parsed = StandIn.safeParse(json);
    if (parsed.success) return parsed.data;
    console.warn('[mail] ignoring an unusable ARIADNE_MICROSOFT_STAND_IN');
  }
  return clientId ? { clientId, ...MICROSOFT } : undefined;
}

/**
 * Signs in with the authorization code flow and PKCE, as a public client:
 * Microsoft's page opens in the system browser and comes back to a
 * listener on this computer.
 */
export function microsoftAuth({
  config,
  fetch,
  openBrowser,
}: {
  config: MicrosoftConfig;
  fetch: Fetch;
  openBrowser: (url: string) => Promise<void>;
}): MicrosoftAuth {
  return {
    servers: { imap: config.imap, smtp: config.smtp },
    async signIn(signal) {
      const stop = new AbortController();
      const cancel = () => stop.abort();
      signal.addEventListener('abort', cancel, { once: true });
      try {
        const redirect = await awaitRedirect({ signal: stop.signal });
        const { verifier, challenge } = pkce();
        await openBrowser(
          authorizeUrl(config, {
            redirectUri: redirect.uri,
            challenge,
            state: redirect.state,
          }),
        );
        const { code } = await redirect.answer;
        const tokens = await requestTokens(
          { config, fetch, signal: stop.signal },
          { code, verifier, redirectUri: redirect.uri },
        );
        if (!tokens.user)
          throw new Error(
            'Microsoft did not say which mail address this account uses.',
          );
        return { ...tokens, user: tokens.user };
      } finally {
        signal.removeEventListener('abort', cancel);
        // Stops the listener whatever happened, a browser that never opened included.
        stop.abort();
      }
    },
    refresh: (refreshToken) =>
      requestTokens({ config, fetch }, { refreshToken }),
  };
}
