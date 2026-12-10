import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  startMicrosoftStandIn,
  type MicrosoftStandIn,
} from '../../test-fixtures/microsoft-login.ts';
import { microsoftAuth, microsoftConfig, type MicrosoftAuth } from './auth.ts';
import { MicrosoftRefused, authorizeUrl, idTokenUser } from './oauth.ts';
import { awaitRedirect } from './redirect.ts';

const SERVERS = {
  imap: { host: '127.0.0.1', port: 1143 },
  smtp: { host: '127.0.0.1', port: 2525 },
};

let standIn: MicrosoftStandIn;
let auth: MicrosoftAuth;
let opened: string[];

beforeEach(async () => {
  standIn = await startMicrosoftStandIn({
    clientId: 'client-1',
    user: 'me@outlook.com',
    accessToken: 'access-1',
  });
  opened = [];
  auth = microsoftAuth({
    config: { clientId: 'client-1', authority: standIn.authority, ...SERVERS },
    fetch: (url, init) => fetch(url, init),
    openBrowser: async (url) => {
      opened.push(url);
      await standIn.browse(url);
    },
  });
});
afterEach(() => standIn.close());

const never = new AbortController().signal;

describe('microsoftAuth', () => {
  it('signs in through the browser with PKCE and names the account', async () => {
    const tokens = await auth.signIn(never);
    expect(tokens).toMatchObject({
      accessToken: 'access-1',
      refreshToken: expect.stringMatching(/^refresh-/) as unknown,
      user: 'me@outlook.com',
    });
    expect(tokens.expiresAt).toBeGreaterThan(Date.now() + 3_000_000);
    const url = new URL(opened[0] ?? '');
    expect(url.searchParams.get('scope')).toBe(
      'openid email offline_access https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send',
    );
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('redirect_uri')).toMatch(
      /^http:\/\/localhost:\d+$/,
    );
  });

  it('says so when the user turns the sign-in down', async () => {
    standIn.deny = true;
    await expect(auth.signIn(never)).rejects.toThrow(
      /cancelled or not allowed/,
    );
  });

  it('stops waiting for the browser when cancelled', async () => {
    const waiting = microsoftAuth({
      config: {
        clientId: 'client-1',
        authority: standIn.authority,
        ...SERVERS,
      },
      fetch,
      openBrowser: () => Promise.resolve(),
    });
    const cancel = new AbortController();
    const signIn = waiting.signIn(cancel.signal);
    setTimeout(() => cancel.abort(), 10);
    await expect(signIn).rejects.toThrow(/cancelled/);
  });

  it('renews the access token, and says when Microsoft wants a new sign-in', async () => {
    const { refreshToken } = await auth.signIn(never);
    const fresh = await auth.refresh(refreshToken);
    expect(fresh.accessToken).toBe('access-1');
    expect(fresh.refreshToken).not.toBe(refreshToken);
    expect(standIn.refreshes).toBe(1);
    standIn.refuseRefresh = true;
    await expect(auth.refresh(fresh.refreshToken)).rejects.toBeInstanceOf(
      MicrosoftRefused,
    );
  });

  it('says so when Microsoft cannot be reached, without the token', async () => {
    await standIn.close();
    const error = await auth.refresh('refresh-secret').catch((e: unknown) => e);
    expect(String(error)).toMatch(/could not reach Microsoft/);
    expect(String(error)).not.toContain('refresh-secret');
  });
});

describe('awaitRedirect', () => {
  it('ignores a request without the right state', async () => {
    const stop = new AbortController();
    const redirect = await awaitRedirect({ signal: stop.signal });
    const port = new URL(redirect.uri).port;
    const wrong = await fetch(`http://127.0.0.1:${port}/?code=x&state=guess`);
    expect(wrong.status).toBe(404);
    const right = await fetch(
      `http://127.0.0.1:${port}/?code=real&state=${redirect.state}`,
    );
    expect(right.status).toBe(200);
    await expect(redirect.answer).resolves.toEqual({ code: 'real' });
  });

  it('gives up after its time runs out', async () => {
    const redirect = await awaitRedirect({
      signal: new AbortController().signal,
      timeoutMs: 5,
    });
    await expect(redirect.answer).rejects.toThrow(/timed out/);
  });
});

describe('authorizeUrl', () => {
  it('asks Microsoft for a code with the challenge, never the verifier', () => {
    const url = new URL(
      authorizeUrl(
        {
          clientId: 'client-1',
          authority: 'https://login.example/v2.0',
          ...SERVERS,
        },
        { redirectUri: 'http://localhost:5000', challenge: 'abc', state: 's1' },
      ),
    );
    expect(url.origin + url.pathname).toBe(
      'https://login.example/v2.0/authorize',
    );
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'client-1',
      response_type: 'code',
      code_challenge: 'abc',
      state: 's1',
    });
  });
});

describe('idTokenUser', () => {
  const token = (claims: object) =>
    `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.`;

  it('takes the mail address from the claims', () => {
    expect(idTokenUser(token({ email: 'a@outlook.com' }))).toBe(
      'a@outlook.com',
    );
    expect(idTokenUser(token({ preferred_username: 'b@contoso.com' }))).toBe(
      'b@contoso.com',
    );
    expect(idTokenUser(token({ preferred_username: 'not an address' }))).toBe(
      undefined,
    );
    expect(idTokenUser('garbage')).toBe(undefined);
    expect(idTokenUser(undefined)).toBe(undefined);
  });
});

describe('microsoftConfig', () => {
  it('uses Microsoft with the client id, or nothing without one', () => {
    expect(microsoftConfig({}, '')).toBeUndefined();
    expect(microsoftConfig({}, 'client-1')).toMatchObject({
      clientId: 'client-1',
      authority: 'https://login.microsoftonline.com/common/oauth2/v2.0',
      imap: { host: 'outlook.office365.com', port: 993 },
      smtp: { host: 'smtp.office365.com', port: 587 },
    });
  });

  it('takes a stand-in on this computer once, and only there', () => {
    const standInConfig = {
      clientId: 'test',
      authority: 'http://127.0.0.1:4000',
      ...SERVERS,
    };
    const env = { ARIADNE_MICROSOFT_STAND_IN: JSON.stringify(standInConfig) };
    expect(microsoftConfig(env, '')).toEqual(standInConfig);
    expect(env).toEqual({});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const remote = JSON.stringify({
      ...standInConfig,
      authority: 'http://evil.example',
    });
    expect(
      microsoftConfig({ ARIADNE_MICROSOFT_STAND_IN: remote }, ''),
    ).toBeUndefined();
    const remoteMail = JSON.stringify({
      ...standInConfig,
      imap: { host: 'imap.evil.example', port: 993 },
    });
    expect(
      microsoftConfig({ ARIADNE_MICROSOFT_STAND_IN: remoteMail }, ''),
    ).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
