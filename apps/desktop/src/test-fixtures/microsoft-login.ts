import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A stand-in for Microsoft's sign-in (the OAuth 2.0 authorize and token
 * endpoints) on this computer, for tests and end-to-end runs. Its
 * authorize page signs the user in at once and sends the browser back
 * with a code; its token endpoint checks the PKCE verifier. Every access
 * token it hands out is `accessToken`, so the IMAP and SMTP stand-ins can
 * take it as their password.
 */
export interface MicrosoftStandIn {
  /** The endpoints' base, for `MicrosoftConfig.authority`. */
  authority: string;
  /** How many refreshes it answered. */
  readonly refreshes: number;
  /** Turns refreshes down with `invalid_grant`, as a revoked sign-in does. */
  refuseRefresh: boolean;
  /** Answers the next sign-in with `access_denied`, as Cancel on Microsoft's page does. */
  deny: boolean;
  /** Acts as the browser: opens `url` and follows the redirect back. */
  browse(url: string): Promise<void>;
  close(): Promise<void>;
}

export interface MicrosoftStandInOptions {
  clientId: string;
  user: string;
  accessToken: string;
  port?: number;
}

const json = (body: unknown) => JSON.stringify(body);

/** An unsigned ID token whose claims name the user, as Microsoft's carry them. */
function idToken(user: string): string {
  const part = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'none' })}.${part({ email: user, preferred_username: user })}.`;
}

async function formOf(request: IncomingMessage): Promise<URLSearchParams> {
  let body = '';
  for await (const chunk of request) body += String(chunk);
  return new URLSearchParams(body);
}

export async function startMicrosoftStandIn(
  options: MicrosoftStandInOptions,
): Promise<MicrosoftStandIn> {
  /** Codes handed out, with what the token request must match. */
  const codes = new Map<string, { challenge: string; redirectUri: string }>();
  let issued = 0;
  const state = { refreshes: 0, refuseRefresh: false, deny: false };

  const authorize = (url: URL) => {
    const query = url.searchParams;
    const redirectUri = query.get('redirect_uri') ?? '';
    if (
      query.get('client_id') !== options.clientId ||
      query.get('code_challenge_method') !== 'S256' ||
      !redirectUri.startsWith('http://localhost:')
    )
      return { status: 400, location: undefined };
    const back = new URL(redirectUri);
    back.searchParams.set('state', query.get('state') ?? '');
    if (state.deny) {
      state.deny = false;
      back.searchParams.set('error', 'access_denied');
    } else {
      const code = `code-${++issued}`;
      codes.set(code, {
        challenge: query.get('code_challenge') ?? '',
        redirectUri,
      });
      back.searchParams.set('code', code);
    }
    return { status: 302, location: back.href };
  };

  const token = (form: URLSearchParams): { status: number; body: string } => {
    if (form.get('client_id') !== options.clientId)
      return { status: 400, body: json({ error: 'invalid_client' }) };
    const tokens = (extra: object) => ({
      status: 200,
      body: json({
        token_type: 'Bearer',
        access_token: options.accessToken,
        refresh_token: `refresh-${++issued}`,
        expires_in: 3600,
        ...extra,
      }),
    });
    if (form.get('grant_type') === 'refresh_token') {
      if (
        state.refuseRefresh ||
        !form.get('refresh_token')?.startsWith('refresh-')
      )
        return { status: 400, body: json({ error: 'invalid_grant' }) };
      state.refreshes += 1;
      return tokens({});
    }
    const sent = codes.get(form.get('code') ?? '');
    codes.delete(form.get('code') ?? '');
    const verifier = form.get('code_verifier') ?? '';
    const hashed = createHash('sha256').update(verifier).digest('base64url');
    if (
      sent?.challenge !== hashed ||
      form.get('redirect_uri') !== sent.redirectUri
    )
      return { status: 400, body: json({ error: 'invalid_grant' }) };
    return tokens({ id_token: idToken(options.user) });
  };

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'GET' && url.pathname === '/authorize') {
      const { status, location } = authorize(url);
      response.writeHead(status, location ? { location } : {}).end();
      return;
    }
    if (request.method === 'POST' && url.pathname === '/token') {
      void formOf(request).then((form) => {
        const { status, body } = token(form);
        response
          .writeHead(status, { 'content-type': 'application/json' })
          .end(body);
      });
      return;
    }
    response.writeHead(404).end();
  });
  server.on('error', () => undefined);
  await new Promise<void>((resolve) =>
    server.listen(options.port ?? 0, '127.0.0.1', resolve),
  );
  const { port } = server.address() as AddressInfo;
  return {
    authority: `http://127.0.0.1:${port}`,
    get refreshes() {
      return state.refreshes;
    },
    get refuseRefresh() {
      return state.refuseRefresh;
    },
    set refuseRefresh(value) {
      state.refuseRefresh = value;
    },
    get deny() {
      return state.deny;
    },
    set deny(value) {
      state.deny = value;
    },
    async browse(url) {
      const signIn = await fetch(url, { redirect: 'manual' });
      const back = signIn.headers.get('location');
      if (!back) throw new Error(`The stand-in refused ${url}`);
      // The listener waits on 127.0.0.1; `localhost` may resolve to ::1 first.
      await fetch(back.replace('//localhost:', '//127.0.0.1:'));
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
