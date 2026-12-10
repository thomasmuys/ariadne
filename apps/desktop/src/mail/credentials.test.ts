import type { MailAccount, MailStatus } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HostConnectionState } from '../host-client.ts';
import {
  MailCredentials,
  type MailHost,
  type SecretStore,
} from './credentials.ts';
import type { MicrosoftAuth } from './microsoft/auth.ts';
import { MicrosoftRefused, type MicrosoftTokens } from './microsoft/oauth.ts';

const PASSWORD_ACCOUNT: MailAccount = {
  host: 'imap.example.com',
  port: 993,
  user: 'me@example.com',
  smtp: { host: 'smtp.example.com', port: 465 },
  signIn: 'password',
};
const MICROSOFT_ACCOUNT: MailAccount = {
  host: 'outlook.office365.com',
  port: 993,
  user: 'me@outlook.com',
  smtp: { host: 'smtp.office365.com', port: 587 },
  signIn: 'microsoft',
};
const ready = (account: MailAccount): MailStatus => ({
  account,
  state: 'ready',
  syncedAt: null,
});
const LOGIN = { account: PASSWORD_ACCOUNT, secret: 'app-password' };
const HOUR = 3_600_000;

function fakeMicrosoft(now: () => number) {
  let issued = 0;
  let finish = () => undefined as void;
  const tokens = (): MicrosoftTokens => ({
    accessToken: `access-${++issued}`,
    refreshToken: `refresh-${issued}`,
    expiresAt: now() + HOUR,
    user: undefined,
  });
  const auth = {
    servers: {
      imap: { host: 'outlook.office365.com', port: 993 },
      smtp: { host: 'smtp.office365.com', port: 587 },
    },
    signIn: vi.fn((signal: AbortSignal) => {
      // Waits for the "browser" until `finish` or a cancel.
      return new Promise<MicrosoftTokens & { user: string }>(
        (resolve, reject) => {
          finish = () => resolve({ ...tokens(), user: 'me@outlook.com' });
          signal.addEventListener('abort', () =>
            reject(new Error('The Microsoft sign-in was cancelled.')),
          );
        },
      );
    }),
    refresh: vi.fn<(token: string) => Promise<MicrosoftTokens>>(() =>
      Promise.resolve(tokens()),
    ),
  } satisfies MicrosoftAuth;
  return { auth, finish: () => finish() };
}

function fakes({ encryption = true, refuse = false, microsoft = true } = {}) {
  let clock = Date.UTC(2026, 11, 10, 9);
  let stored: string | undefined;
  const secrets: SecretStore = {
    get: () => stored,
    available: () => encryption,
    set: (secret) => {
      stored = secret ?? undefined;
    },
  };
  let account: MailAccount | null = null;
  let listener: ((state: HostConnectionState) => void) | undefined;
  const call = vi.fn((method: string, params?: { account?: MailAccount }) => {
    if (method === 'mail.connect') {
      if (refuse)
        return Promise.reject(
          new Error('The server refused the user name or app password.'),
        );
      account = params?.account ?? null;
    }
    if (method === 'mail.disconnect') account = null;
    return Promise.resolve(
      account
        ? ready(account)
        : { account: null, state: 'none', syncedAt: null },
    );
  });
  const host = {
    call,
    onState: (next: (state: HostConnectionState) => void) => {
      listener = next;
      return () => undefined;
    },
  } as unknown as MailHost;
  const fakeAuth = fakeMicrosoft(() => clock);
  const credentials = new MailCredentials({
    host,
    secrets,
    microsoft: microsoft ? fakeAuth.auth : undefined,
    now: () => clock,
  });
  return {
    credentials,
    call,
    microsoft: fakeAuth,
    stored: () => stored,
    connected: () => listener?.({ status: 'connected', health: {} as never }),
    /** Moves the clock on and runs the minute timer once. */
    later: async (ms: number) => {
      clock += ms;
      await vi.advanceTimersByTimeAsync(60_000);
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('MailCredentials with an app password', () => {
  it('keeps the password only once the host signed in with it', async () => {
    const fake = fakes();
    await expect(fake.credentials.connect(LOGIN)).resolves.toEqual(
      ready(PASSWORD_ACCOUNT),
    );
    expect(fake.call).toHaveBeenCalledWith('mail.connect', LOGIN);
    expect(fake.stored()).toBe('app-password');
  });

  it('keeps nothing when the host refuses the sign-in', async () => {
    const fake = fakes({ refuse: true });
    await expect(fake.credentials.connect(LOGIN)).rejects.toThrow(/refused/);
    expect(fake.stored()).toBeUndefined();
  });

  it('refuses to connect when the computer cannot encrypt the password', async () => {
    const fake = fakes({ encryption: false });
    await expect(fake.credentials.connect(LOGIN)).rejects.toThrow(/securely/);
    expect(fake.call).not.toHaveBeenCalled();
  });

  it('refuses a login that is not one, or that claims a Microsoft account', async () => {
    const fake = fakes();
    await expect(fake.credentials.connect({ secret: 'x' })).rejects.toThrow();
    await expect(
      fake.credentials.connect({ ...LOGIN, account: MICROSOFT_ACCOUNT }),
    ).rejects.toThrow(/Sign in with Microsoft/);
    expect(fake.call).not.toHaveBeenCalled();
  });

  it('hands the stored password to the host on every connect', async () => {
    const fake = fakes();
    const stop = fake.credentials.follow();
    fake.connected();
    await settle();
    expect(fake.call).not.toHaveBeenCalled();
    await fake.credentials.connect(LOGIN);
    fake.connected();
    await settle();
    expect(fake.call).toHaveBeenLastCalledWith('mail.unlock', {
      secret: 'app-password',
    });
    stop();
  });

  it('forgets the password on disconnect', async () => {
    const fake = fakes();
    await fake.credentials.connect(LOGIN);
    await fake.credentials.disconnect();
    expect(fake.stored()).toBeUndefined();
    expect(fake.call).toHaveBeenLastCalledWith('mail.disconnect');
  });

  it('keeps nothing when a disconnect comes while signing in', async () => {
    const fake = fakes();
    const connecting = fake.credentials.connect(LOGIN);
    await fake.credentials.disconnect();
    await expect(connecting).rejects.toThrow(/changed/);
    expect(fake.stored()).toBeUndefined();
  });
});

describe('MailCredentials with a Microsoft account', () => {
  it('hands a new account its token even while an older refresh still runs', async () => {
    const fake = fakes();
    let first = fake.credentials.signInWithMicrosoft();
    fake.microsoft.finish();
    await first;
    fake.credentials.follow();
    let release = (): void => undefined;
    fake.microsoft.auth.refresh.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve({
              accessToken: 'stale',
              refreshToken: 'stale-refresh',
              expiresAt: 0,
              user: undefined,
            });
        }),
    );
    fake.connected();
    await settle();
    first = fake.credentials.signInWithMicrosoft();
    fake.microsoft.finish();
    await first;
    fake.connected();
    await settle();
    release();
    await settle();
    expect(fake.call).toHaveBeenLastCalledWith('mail.unlock', {
      secret: 'access-3',
    });
    expect(fake.stored()).toBe('refresh-3');
  });

  it('signs in, connects the host with the access token and keeps the refresh token', async () => {
    const fake = fakes();
    const signingIn = fake.credentials.signInWithMicrosoft();
    fake.microsoft.finish();
    await expect(signingIn).resolves.toEqual(ready(MICROSOFT_ACCOUNT));
    expect(fake.call).toHaveBeenCalledWith('mail.connect', {
      account: MICROSOFT_ACCOUNT,
      secret: 'access-1',
    });
    expect(fake.stored()).toBe('refresh-1');
  });

  it('says so when this build has no Microsoft client id', async () => {
    const fake = fakes({ microsoft: false });
    await expect(fake.credentials.signInWithMicrosoft()).rejects.toThrow(
      /not set up/,
    );
  });

  it('keeps nothing when cancelled or disconnected while the browser is open', async () => {
    const fake = fakes();
    const cancelled = fake.credentials.signInWithMicrosoft();
    fake.credentials.cancelSignIn();
    await expect(cancelled).rejects.toThrow(/cancelled/);
    const disconnected = fake.credentials.signInWithMicrosoft();
    await fake.credentials.disconnect();
    await expect(disconnected).rejects.toThrow(/cancelled/);
    expect(fake.stored()).toBeUndefined();
    expect(fake.call).not.toHaveBeenCalledWith(
      'mail.connect',
      expect.anything(),
    );
  });

  it('renews the token when the host connects, and before it runs out', async () => {
    vi.useFakeTimers();
    const fake = fakes();
    const signingIn = fake.credentials.signInWithMicrosoft();
    fake.microsoft.finish();
    await signingIn;
    const stop = fake.credentials.follow();

    // A restarted host has no token: it gets a fresh one at once.
    fake.connected();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.microsoft.auth.refresh).toHaveBeenLastCalledWith('refresh-1');
    expect(fake.call).toHaveBeenLastCalledWith('mail.unlock', {
      secret: 'access-2',
    });
    expect(fake.stored()).toBe('refresh-2');

    await fake.later(30 * 60_000);
    expect(fake.microsoft.auth.refresh).toHaveBeenCalledTimes(1);
    await fake.later(26 * 60_000);
    expect(fake.microsoft.auth.refresh).toHaveBeenCalledTimes(2);
    expect(fake.call).toHaveBeenLastCalledWith('mail.unlock', {
      secret: 'access-3',
    });
    stop();
  });

  it('retries a renewal that failed, and stops once Microsoft wants a new sign-in', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fake = fakes();
    const signingIn = fake.credentials.signInWithMicrosoft();
    fake.microsoft.finish();
    await signingIn;
    const stop = fake.credentials.follow();
    fake.microsoft.auth.refresh.mockRejectedValueOnce(new Error('offline'));
    fake.connected();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.call).not.toHaveBeenCalledWith(
      'mail.unlock',
      expect.anything(),
    );
    await fake.later(0);
    expect(fake.call).toHaveBeenLastCalledWith('mail.unlock', {
      secret: 'access-2',
    });

    fake.microsoft.auth.refresh.mockRejectedValue(
      new MicrosoftRefused('Microsoft wants you to sign in again.'),
    );
    await fake.later(HOUR);
    const tries = fake.microsoft.auth.refresh.mock.calls.length;
    await fake.later(HOUR);
    expect(fake.microsoft.auth.refresh).toHaveBeenCalledTimes(tries);
    // The refresh token stays: only a new sign-in replaces it.
    expect(fake.stored()).toBe('refresh-2');
    stop();
  });
});
