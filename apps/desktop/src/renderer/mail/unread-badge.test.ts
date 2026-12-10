// @vitest-environment happy-dom
import type { HostEvent, MailStatus } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { HostConnectionState } from '../../host-client.ts';
import { createUnreadBadge } from './unread-badge.ts';

const account = {
  host: 'imap.example.com',
  port: 993,
  user: 'me@example.com',
  smtp: null,
  signIn: 'password' as const,
};

const status = (unread: number): MailStatus => ({
  account,
  state: 'ready',
  syncedAt: null,
  unread,
});

const settle = () => new Promise((resolve) => setTimeout(resolve));

function setup(answer: () => Promise<MailStatus>) {
  const events: ((event: HostEvent) => void)[] = [];
  const api = {
    call: vi.fn(answer),
    getHostState: async (): Promise<HostConnectionState> => ({
      status: 'connected',
      health: {
        status: 'ok',
        protocolVersion: 1,
        hostVersion: '0.0.0',
        startedAt: '2026-12-10T08:00:00.000Z',
      },
    }),
    onHostEvent: (listener: (event: HostEvent) => void) => {
      events.push(listener);
      return () => undefined;
    },
    onHostState: () => () => undefined,
  };
  const row = document.createElement('button');
  row.textContent = 'Mail';
  createUnreadBadge(row, api as never);
  const badge = () => row.querySelector<HTMLElement>('.nav-badge')!;
  const changed = (next: MailStatus) => {
    for (const listener of events)
      listener({
        type: 'event',
        event: 'mail.changed',
        data: { status: next },
      });
  };
  return { row, badge, changed, api };
}

describe('unread badge', () => {
  it('shows the unread count on the Mail row, and drops it when read', async () => {
    const t = setup(async () => status(3));
    await settle();
    expect(t.api.call).toHaveBeenCalledWith('mail.status');
    expect(t.badge().hidden).toBe(false);
    expect(t.badge().textContent).toBe('3');
    expect(t.row.getAttribute('aria-description')).toBe('3 unread messages');
    t.changed(status(1));
    expect(t.row.getAttribute('aria-description')).toBe('1 unread message');
    t.changed(status(0));
    expect(t.badge().hidden).toBe(true);
    expect(t.row.hasAttribute('aria-description')).toBe(false);
  });

  it('keeps a pushed change over an older answer', async () => {
    let release: (value: MailStatus) => void = () => undefined;
    const t = setup(
      () => new Promise<MailStatus>((resolve) => (release = resolve)),
    );
    await settle();
    t.changed(status(0));
    release(status(4));
    await settle();
    expect(t.badge().hidden).toBe(true);
  });

  it('shows nothing without an account', async () => {
    const t = setup(async () => ({
      account: null,
      state: 'none',
      syncedAt: null,
      unread: 2,
    }));
    await settle();
    expect(t.badge().hidden).toBe(true);
  });
});
