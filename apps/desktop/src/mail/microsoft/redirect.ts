import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** How long the browser has to finish signing in. */
export const SIGN_IN_TIMEOUT_MS = 5 * 60_000;

const DONE_PAGE = `<!doctype html><meta charset="utf-8"><title>Ariadne</title>
<body style="font:16px system-ui,sans-serif;margin:48px">
<p>You are signed in. You can close this tab and go back to Ariadne.</p>`;

const FAILED_PAGE = `<!doctype html><meta charset="utf-8"><title>Ariadne</title>
<body style="font:16px system-ui,sans-serif;margin:48px">
<p>Microsoft did not sign you in. Go back to Ariadne to try again.</p>`;

/** What Microsoft sent back to the redirect address. */
export interface RedirectAnswer {
  code: string;
}

/** A sign-in waiting for the browser to come back to this computer. */
export interface Redirect {
  /** `http://localhost:<port>`: Entra matches `http://localhost` on any port. */
  uri: string;
  /** The value Microsoft must send back, so no other page can answer. */
  state: string;
  /** The code, or a rejection with words for the user. */
  answer: Promise<RedirectAnswer>;
}

function listen(server: Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
}

/** Why the browser came back without a code, in words for the user. */
function refusal(error: string): string {
  if (error === 'access_denied' || error === 'consent_required')
    return 'The sign-in was cancelled or not allowed. A work account may need its admin to allow Ariadne first.';
  return `Microsoft did not sign you in (${error.slice(0, 60)}).`;
}

/**
 * Listens on this computer for the browser's return from Microsoft's
 * sign-in (RFC 8252 7.3). Only a request with the right `state` counts;
 * anything else gets a 404 and the wait goes on. It stops at the first
 * answer, on `signal`, or after `timeoutMs`.
 */
export async function awaitRedirect({
  signal,
  timeoutMs = SIGN_IN_TIMEOUT_MS,
}: {
  signal: AbortSignal;
  timeoutMs?: number;
}): Promise<Redirect> {
  const state = randomBytes(16).toString('base64url');
  let settle: {
    resolve(answer: RedirectAnswer): void;
    reject(error: Error): void;
  };
  const answer = new Promise<RedirectAnswer>((resolve, reject) => {
    settle = { resolve, reject };
  });
  const handle: Parameters<typeof createServer>[1] = (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    if (url.pathname !== '/' || url.searchParams.get('state') !== state) {
      response.writeHead(404).end();
      return;
    }
    const code = url.searchParams.get('code');
    const error = url.searchParams.get('error');
    response
      .writeHead(code ? 200 : 400, {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy':
          "default-src 'none'; style-src 'unsafe-inline'",
      })
      .end(code ? DONE_PAGE : FAILED_PAGE);
    if (code) settle.resolve({ code });
    else settle.reject(new Error(refusal(error ?? 'no_code')));
  };
  // Browsers may try `localhost` on IPv6 first: listen on both loopbacks.
  const v4 = createServer(handle);
  const v6 = createServer(handle);
  for (const server of [v4, v6]) server.on('error', () => undefined);
  await listen(v4, 0, '127.0.0.1');
  const { port } = v4.address() as AddressInfo;
  // No IPv6 loopback here: IPv4 alone still works.
  await listen(v6, port, '::1').catch(() => undefined);

  const timer = setTimeout(
    () =>
      settle.reject(new Error('The Microsoft sign-in timed out. Try again.')),
    timeoutMs,
  );
  const abort = () =>
    settle.reject(new Error('The Microsoft sign-in was cancelled.'));
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  void answer
    .catch(() => undefined)
    .finally(() => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      // `close` also ends idle keep-alive connections; the page still goes out.
      for (const server of [v4, v6]) server.close();
    });
  return { uri: `http://localhost:${port}`, state, answer };
}
