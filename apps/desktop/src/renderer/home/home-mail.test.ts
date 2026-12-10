// @vitest-environment happy-dom
import type { HostEvent, MailStatus, MailSummary } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createHomeMail, unreadMail } from './home-mail.ts';

let n = 0;
function message(
  subject: string,
  date: string,
  fields: Partial<MailSummary> = {},
): MailSummary {
  n += 1;
  return {
    id: n,
    from: { name: `Sender ${n}`, address: `s${n}@example.com` },
    subject,
    date,
    seen: false,
    triage: null,
    summary: null,
    replied: false,
    messageId: null,
    ...fields,
  };
}

const connected: MailStatus = {
  account: {
    host: 'imap.example.com',
    port: 993,
    user: 'me@example.com',
    smtp: null,
    signIn: 'password',
  },
  state: 'ready',
  syncedAt: null,
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(status: MailStatus, inbox: MailSummary[]) {
  const listeners = new Set<(event: HostEvent) => void>();
  const state = { status, inbox };
  const call = vi.fn((method: string) =>
    Promise.resolve(method === 'mail.status' ? state.status : state.inbox),
  );
  const openMail = vi.fn();
  const mail = createHomeMail({
    api: {
      call,
      onHostEvent: (listener: (event: HostEvent) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    } as never,
    openMail,
    onError: (error) => {
      throw error;
    },
  });
  document.body.replaceChildren(mail.element);
  return {
    mail,
    state,
    call,
    openMail,
    texts: (selector: string) =>
      [...mail.element.querySelectorAll(selector)].map((e) => e.textContent),
    changed: () => {
      for (const listener of listeners)
        listener({
          type: 'event',
          event: 'mail.changed',
          data: { status: state.status },
        });
    },
  };
}

describe('unreadMail', () => {
  it('counts unread messages and keeps the newest few', () => {
    const list = [
      message('Old', '2026-12-08T09:00:00.000Z'),
      message('Read', '2026-12-10T09:00:00.000Z', { seen: true }),
      message('Newest', '2026-12-10T08:00:00.000Z'),
      message('Middle', '2026-12-09T09:00:00.000Z'),
    ];
    const { count, newest } = unreadMail(list, 2);
    expect(count).toBe(3);
    expect(newest.map((m) => m.subject)).toEqual(['Newest', 'Middle']);
  });
});

describe('Home mail', () => {
  it('stays hidden while no mail account is connected', async () => {
    const t = setup({ account: null, state: 'none', syncedAt: null }, []);
    t.mail.show();
    await flush();
    expect(t.mail.element.hidden).toBe(true);
    expect(t.call).not.toHaveBeenCalledWith('mail.list');
  });

  it('shows the unread count and newest messages, each opening in Mail', async () => {
    const t = setup(connected, [
      message('Invoice', '2026-12-10T08:00:00.000Z', {
        from: { name: 'Ada', address: 'ada@example.com' },
      }),
      message('Lunch?', '2026-12-10T09:00:00.000Z', {
        from: { name: '', address: 'bob@example.com' },
      }),
    ]);
    t.mail.show();
    await flush();
    expect(t.mail.element.hidden).toBe(false);
    expect(t.mail.element.querySelector('h2')?.textContent).toBe(
      'Mail · 2 unread',
    );
    expect(t.texts('.home-task-title')).toEqual(['Lunch?', 'Invoice']);
    expect(t.texts('.home-mail-from')).toEqual(['bob@example.com', 'Ada']);
    t.mail.element.querySelector<HTMLButtonElement>('.home-item')!.click();
    // The newest, Lunch?, was made last.
    expect(t.openMail).toHaveBeenCalledWith(n);
    t.mail.element.querySelector<HTMLButtonElement>('.home-more')!.click();
    expect(t.openMail).toHaveBeenLastCalledWith();
  });

  it('follows the inbox while shown, and not once hidden', async () => {
    const t = setup(connected, [message('Hi', '2026-12-10T08:00:00.000Z')]);
    t.mail.show();
    await flush();
    t.state.inbox = [];
    t.changed();
    await flush();
    expect(t.texts('.hint')).toEqual(['No unread mail.']);

    t.mail.hide();
    const calls = t.call.mock.calls.length;
    t.changed();
    await flush();
    expect(t.call.mock.calls.length).toBe(calls);
  });
});
