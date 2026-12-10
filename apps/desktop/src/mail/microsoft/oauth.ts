import { createHash, randomBytes } from 'node:crypto';
import type { SmtpServer } from '@ariadne/contracts';
import { z } from 'zod';

/**
 * Ariadne's app registration in Microsoft Entra: a public client (no
 * secret) for work and personal accounts, with the redirect URI
 * `http://localhost`. It names the app to Microsoft and grants nothing.
 */
export const MICROSOFT_CLIENT_ID = '54805996-e034-4dcb-a345-686f0fd51293';

/** A mail server's host and port; contracts' `SmtpServer` fits IMAP too. */
export type MailServer = SmtpServer;

/** Where a Microsoft account signs in, and where its mail lives. */
export interface MicrosoftConfig {
  clientId: string;
  /** The OAuth 2.0 endpoints' base: `…/authorize` and `…/token`. */
  authority: string;
  imap: MailServer;
  smtp: MailServer;
}

/** Microsoft's own endpoints and servers, for work and personal accounts. */
export const MICROSOFT: Omit<MicrosoftConfig, 'clientId'> = {
  authority: 'https://login.microsoftonline.com/common/oauth2/v2.0',
  imap: { host: 'outlook.office365.com', port: 993 },
  smtp: { host: 'smtp.office365.com', port: 587 },
};

/**
 * IMAP and SMTP access, a refresh token (`offline_access`), and the
 * account's mail address in the ID token (`openid email`).
 */
export const MICROSOFT_SCOPES = [
  'openid',
  'email',
  'offline_access',
  'https://outlook.office.com/IMAP.AccessAsUser.All',
  'https://outlook.office.com/SMTP.Send',
].join(' ');

/** What a sign-in or a refresh gives. */
export interface MicrosoftTokens {
  accessToken: string;
  refreshToken: string;
  /** When the access token runs out, in ms since the epoch. */
  expiresAt: number;
  /** The account's mail address; only a sign-in tells it. */
  user: string | undefined;
}

/** Microsoft turned the refresh token down: only signing in again helps. */
export class MicrosoftRefused extends Error {}

/** A PKCE pair: the verifier stays here, its hash goes to the browser. */
export function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

/** The address that opens Microsoft's sign-in in the browser. */
export function authorizeUrl(
  config: MicrosoftConfig,
  {
    redirectUri,
    challenge,
    state,
  }: { redirectUri: string; challenge: string; state: string },
): string {
  const query = new URLSearchParams({
    client_id: config.clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    response_mode: 'query',
    scope: MICROSOFT_SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  return `${config.authority}/authorize?${query.toString()}`;
}

const TokenAnswer = z.object({
  access_token: z.string().min(1).max(16_000),
  refresh_token: z.string().min(1).max(16_000).optional(),
  expires_in: z.coerce.number().int().positive().max(86_400),
  id_token: z.string().max(16_000).optional(),
});

const TokenError = z.object({ error: z.string().max(100) });

const IdClaims = z.object({
  email: z.string().max(320).optional(),
  preferred_username: z.string().max(320).optional(),
});

const ADDRESS = /^[^\s@]+@[^\s@]+$/;

/**
 * The mail address in an ID token from the token endpoint. It came
 * straight from Microsoft over TLS, so its signature needs no check here
 * (OpenID Connect Core 3.1.3.7).
 */
export function idTokenUser(idToken: string | undefined): string | undefined {
  const payload = idToken?.split('.')[1];
  if (!payload) return undefined;
  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    // Not JSON: the token says nothing usable.
    return undefined;
  }
  const parsed = IdClaims.safeParse(claims);
  if (!parsed.success) return undefined;
  const { email, preferred_username: name } = parsed.data;
  return [email, name].find((value) => value && ADDRESS.test(value));
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Largest token answer read; Microsoft's run to a few KB. */
const MAX_ANSWER_BYTES = 64_000;

/** The body as JSON, or undefined when it is too large or not JSON. */
async function jsonOf(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => '');
  if (text.length > MAX_ANSWER_BYTES) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    // Not JSON: the caller says Microsoft's answer could not be read.
    return undefined;
  }
}

/**
 * Asks the token endpoint for tokens: with the code from a sign-in, or
 * with a refresh token. Errors carry Microsoft's error code, never a token.
 */
export async function requestTokens(
  {
    config,
    fetch,
    signal,
    now = Date.now,
  }: {
    config: MicrosoftConfig;
    fetch: Fetch;
    /** Stops the request, as when the user cancels the sign-in. */
    signal?: AbortSignal;
    now?: () => number;
  },
  grant:
    | { code: string; verifier: string; redirectUri: string }
    | { refreshToken: string },
): Promise<MicrosoftTokens> {
  const body = new URLSearchParams({
    client_id: config.clientId,
    scope: MICROSOFT_SCOPES,
    ...('code' in grant
      ? {
          grant_type: 'authorization_code',
          code: grant.code,
          code_verifier: grant.verifier,
          redirect_uri: grant.redirectUri,
        }
      : { grant_type: 'refresh_token', refresh_token: grant.refreshToken }),
  });
  let response: Response;
  try {
    response = await fetch(`${config.authority}/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.any([
        AbortSignal.timeout(30_000),
        ...(signal ? [signal] : []),
      ]),
    });
  } catch {
    throw new Error('Ariadne could not reach Microsoft. Check the connection.');
  }
  const answer = await jsonOf(response);
  if (!response.ok) {
    const code = TokenError.safeParse(answer).data?.error ?? response.status;
    if (code === 'invalid_grant')
      throw new MicrosoftRefused('Microsoft wants you to sign in again.');
    throw new Error(`Microsoft did not sign you in (${code}).`);
  }
  const tokens = TokenAnswer.safeParse(answer);
  if (!tokens.success)
    throw new Error('Microsoft sent an answer Ariadne cannot read.');
  const refreshToken =
    tokens.data.refresh_token ??
    ('refreshToken' in grant ? grant.refreshToken : undefined);
  if (!refreshToken)
    throw new Error('Microsoft did not let Ariadne stay signed in.');
  return {
    accessToken: tokens.data.access_token,
    refreshToken,
    expiresAt: now() + tokens.data.expires_in * 1000,
    user: idTokenUser(tokens.data.id_token),
  };
}
