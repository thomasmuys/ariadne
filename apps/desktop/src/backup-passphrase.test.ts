import type { BackupStatus } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  BackupPassphraseKeeper,
  type PassphraseHost,
} from './backup-passphrase.ts';
import type { HostConnectionState } from './host-client.ts';

const CONNECTED = {
  status: 'connected',
  health: {
    status: 'ok',
    protocolVersion: 1,
    hostVersion: '0.0.0',
    startedAt: '2026-12-10T08:00:00.000Z',
  },
} satisfies HostConnectionState;

const settle = () => new Promise((resolve) => setTimeout(resolve));

function setup({
  stored,
  available = true,
}: { stored?: string; available?: boolean } = {}) {
  let secret = stored;
  const secrets = {
    get: () => secret,
    available: () => available,
    set: vi.fn((next: string | null) => {
      secret = next ?? undefined;
    }),
  };
  let listener: (state: HostConnectionState) => void = () => undefined;
  const sent: (string | null)[] = [];
  const call = vi.fn(
    (_method: string, params: { passphrase: string | null }) => {
      sent.push(params.passphrase);
      return Promise.resolve({} as BackupStatus);
    },
  );
  const host = {
    call,
    onState: (next: (state: HostConnectionState) => void) => {
      listener = next;
      return () => undefined;
    },
  } as unknown as PassphraseHost;
  const keeper = new BackupPassphraseKeeper({ host, secrets });
  keeper.follow();
  return {
    keeper,
    secrets,
    sent,
    call,
    connect: () => listener(CONNECTED),
    stored: () => secret,
  };
}

describe('BackupPassphraseKeeper', () => {
  it('hands the stored passphrase to the host at every connect', async () => {
    const { connect, sent } = setup({ stored: 'correct horse' });
    connect();
    await settle();
    connect();
    await settle();
    expect(sent).toEqual(['correct horse', 'correct horse']);
  });

  it('sends nothing at connect when no passphrase is stored', async () => {
    const { connect, call } = setup();
    connect();
    await settle();
    expect(call).not.toHaveBeenCalled();
  });

  it('keeps a passphrase only once the host took it', async () => {
    const { keeper, call, stored } = setup();
    call.mockRejectedValueOnce(new Error('Ariadne is shutting down.'));
    await expect(keeper.set('correct horse')).rejects.toThrow('shutting down');
    expect(stored()).toBeUndefined();
    await keeper.set('correct horse');
    expect(stored()).toBe('correct horse');
    await keeper.set(null);
    expect(stored()).toBeUndefined();
  });

  it('refuses a short passphrase and one it cannot store securely', async () => {
    await expect(setup().keeper.set('short')).rejects.toThrow(
      'at least 8 characters',
    );
    const { keeper, call } = setup({ available: false });
    await expect(keeper.set('correct horse')).rejects.toThrow('securely');
    expect(call).not.toHaveBeenCalled();
    // Turning it off needs no keychain.
    await keeper.set(null);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('never lets an older connect land after a newer passphrase', async () => {
    const { keeper, connect, sent, call } = setup({ stored: 'old passphrase' });
    let answer!: () => void;
    call.mockImplementationOnce((_method, params) => {
      sent.push(params.passphrase);
      return new Promise((resolve) => {
        answer = () => resolve({} as BackupStatus);
      });
    });
    connect();
    const setting = keeper.set('new passphrase');
    await settle();
    expect(sent).toEqual(['old passphrase']);
    answer();
    await setting;
    expect(sent).toEqual(['old passphrase', 'new passphrase']);
  });

  it('keeps the passphrase of a restored backup only on a computer without one', () => {
    const fresh = setup();
    fresh.keeper.keepAfterRestore('correct horse');
    expect(fresh.stored()).toBe('correct horse');

    const used = setup({ stored: 'my own passphrase' });
    used.keeper.keepAfterRestore('an older passphrase');
    expect(used.stored()).toBe('my own passphrase');

    const none = setup();
    none.keeper.keepAfterRestore(undefined);
    expect(none.secrets.set).not.toHaveBeenCalled();
  });
});
