// @vitest-environment happy-dom
import type {
  HostEvent,
  MailConversation,
  MailConversationSummary,
  MailScheduled,
  MailStatus,
} from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { laterPicks } from './later-menu.ts';
import { createMailView, type MailViewOptions } from './mail-view.ts';
import {
  mailFolders,
  mailItem,
  mailMessage,
  mailRow,
} from './mail-test-setup.ts';
import { scheduledState } from './scheduled-list.ts';
import { sentLaterText } from './view-later.ts';

const READY: MailStatus = {
  account: {
    host: 'imap.example.com',
    port: 993,
    user: 'me@example.com',
    smtp: null,
    signIn: 'password',
  },
  state: 'ready',
  syncedAt: '2026-12-10T09:00:00.000Z',
  unread: 1,
};

const flush = () => new Promise((resolve) => setTimeout(resolve));

const SNOOZED = mailRow(9, {
  subject: 'Tickets',
  seen: true,
  snoozedUntil: '2099-01-05T08:00:00.000Z',
});

const scheduledMail = (fields: Partial<MailScheduled> = {}): MailScheduled => ({
  id: '00000000-0000-4000-8000-000000000007',
  kind: 'new',
  answers: null,
  to: ['bo@example.com'],
  cc: [],
  bcc: [],
  subject: 'Plans',
  text: 'See you there.',
  sendAt: '2099-01-05T08:00:00.000Z',
  state: 'waiting',
  error: null,
  retrying: false,
  ...fields,
});

function setUp() {
  const root = document.createElement('section');
  document.body.replaceChildren(root);
  const listeners: ((event: HostEvent) => void)[] = [];
  let inbox: MailConversationSummary[] = [mailRow(1), mailRow(2)];
  let snoozed = [SNOOZED];
  let scheduled = [scheduledMail()];
  const call = vi.fn((method: string, params?: Record<string, unknown>) => {
    switch (method) {
      case 'mail.status':
      case 'mail.sync':
        return Promise.resolve(READY);
      case 'mail.list':
        return Promise.resolve(inbox);
      case 'mail.folders':
        return Promise.resolve(mailFolders());
      case 'mail.drafts':
        return Promise.resolve([
          {
            id: '00000000-0000-4000-8000-000000000008',
            to: 'bo@example.com',
            cc: '',
            bcc: '',
            subject: 'Plans',
            text: 'See you there.',
            writtenBy: null,
            updatedAt: '2026-12-10T09:00:00.000Z',
          },
        ]);
      case 'mail.snoozed':
        return Promise.resolve(snoozed);
      case 'mail.scheduled':
        return Promise.resolve(scheduled);
      case 'mail.snooze': {
        const id = params?.['id'] as number;
        snoozed = [
          ...snoozed,
          { ...mailRow(id), snoozedUntil: params?.['until'] as string },
        ];
        inbox = inbox.filter((row) => row.id !== id);
        return Promise.resolve({ until: params?.['until'] });
      }
      case 'mail.unsnooze':
        inbox = [mailRow(params?.['id'] as number), ...inbox];
        snoozed = snoozed.filter((row) => row.id !== params?.['id']);
        return Promise.resolve(null);
      case 'mail.unschedule':
        scheduled = [];
        return Promise.resolve({
          kind: 'new',
          id: '00000000-0000-4000-8000-000000000008',
        });
      case 'mail.sendScheduled':
        scheduled = [];
        return Promise.resolve({ sentAt: '2026-12-10T10:00:00.000Z' });
      case 'mail.conversation': {
        const id = params?.['id'] as number;
        const answer: MailConversation = {
          id,
          folder: 'inbox',
          subject: `Subject ${id}`,
          messages: [mailItem(id)],
          replyTo: id,
          ...(id === SNOOZED.id ? { snoozedUntil: SNOOZED.snoozedUntil } : {}),
        };
        return Promise.resolve(answer);
      }
      case 'mail.get':
        return Promise.resolve(mailMessage(params?.['id'] as number));
      default:
        return Promise.reject(new Error(method));
    }
  });
  const onError = vi.fn();
  const view = createMailView({
    root,
    api: {
      call,
      onHostEvent: (listener: (event: HostEvent) => void) => {
        listeners.push(listener);
        return () => undefined;
      },
    } as unknown as MailViewOptions['api'],
    openTask: vi.fn(),
    aiChoice: () => ({ provider: 'claude', model: 'claude-haiku-5-5' }),
    search: vi.fn(),
    pages: () => [],
    project: () => undefined,
    onPageCreated: vi.fn(),
    openPage: vi.fn(),
    onError,
  });
  return {
    root,
    view,
    call,
    onError,
    emit: (event: HostEvent) =>
      listeners.forEach((listener) => listener(event)),
  };
}

const row = (root: HTMLElement, key: string) =>
  root.querySelector<HTMLButtonElement>(`button[data-folder="${key}"]`);
const listed = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('.mail-item[data-mail-id]')].map(
    (item) => Number(item.dataset['mailId']),
  );
const press = (target: HTMLElement, key: string) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
const menuItem = (text: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (item) => item.textContent?.startsWith(text),
  );
const buttonNamed = (root: HTMLElement, text: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    (each) => each.textContent === text && !each.closest('[hidden]'),
  );

describe('mail for later', () => {
  beforeEach(() => document.body.replaceChildren());
  afterEach(() => vi.useRealTimers());

  it('offers later today, tomorrow, the weekend and next week, each with its time', () => {
    // Wednesday 9 December 2026, 10:20 local time.
    const picks = laterPicks(new Date(2026, 11, 9, 10, 20));
    expect(picks.map((pick) => [pick.pick, pick.at])).toEqual([
      ['today', new Date(2026, 11, 9, 13)],
      ['tomorrow', new Date(2026, 11, 10, 9)],
      ['weekend', new Date(2026, 11, 12, 9)],
      ['week', new Date(2026, 11, 14, 9)],
    ]);
    // Late on a Friday: not later today, and Saturday is tomorrow.
    expect(
      laterPicks(new Date(2026, 11, 11, 22)).map((pick) => pick.pick),
    ).toEqual(['tomorrow', 'week']);
    // Sunday: Monday morning is tomorrow, once.
    expect(
      laterPicks(new Date(2026, 11, 13, 22)).map((pick) => pick.pick),
    ).toEqual(['tomorrow']);
  });

  it('lists Snoozed and Scheduled under the inbox with their counts', async () => {
    const app = setUp();
    void app.view.show();
    await flush();
    const rows = [
      ...app.root.querySelectorAll<HTMLElement>('.mail-folders .mail-folder'),
    ].map((each) => each.dataset['folder']);
    expect(rows.slice(0, 3)).toEqual(['inbox', 'snoozed', 'scheduled']);
    expect(row(app.root, 'snoozed')?.getAttribute('aria-label')).toBe(
      'Snoozed, 1',
    );
    row(app.root, 'snoozed')?.click();
    await flush();
    expect(listed(app.root)).toEqual([9]);
    expect(app.root.querySelector('.mail-folder-title')?.textContent).toBe(
      'Snoozed',
    );
  });

  it('snoozes the focused conversation with H, and Undo brings it back', async () => {
    const app = setUp();
    void app.view.show();
    await flush();
    const first = app.root.querySelector<HTMLElement>('[data-mail-id="1"]')!;
    first.focus();
    press(first, 'h');
    await flush();
    await flush();
    menuItem('Tomorrow')?.click();
    await flush();
    const asked = app.call.mock.calls.find(([m]) => m === 'mail.snooze');
    expect(asked?.[1]).toMatchObject({ id: 1 });
    expect(new Date(asked?.[1]?.['until'] as string).getHours()).toBe(9);
    expect(listed(app.root)).toEqual([2]);
    const undo = app.root.querySelector('.mail-undo-text')?.textContent;
    expect(undo).toMatch(/^Snoozed “Subject 1” until tomorrow, /);
    buttonNamed(app.root, 'Undo')?.click();
    await flush();
    expect(app.call).toHaveBeenCalledWith('mail.unsnooze', { id: 1 });
    expect(listed(app.root)).toContain(1);
  });

  it('shows when a snoozed conversation comes back, with Unsnooze', async () => {
    const app = setUp();
    void app.view.show();
    await flush();
    row(app.root, 'snoozed')?.click();
    await flush();
    app.root.querySelector<HTMLElement>('[data-mail-id="9"]')?.click();
    await flush();
    expect(app.root.querySelector('.mail-snoozed-until')?.textContent).toMatch(
      /^Snoozed until /,
    );
    // Opened from Snoozed, the list stays there.
    expect(row(app.root, 'snoozed')?.getAttribute('aria-current')).toBe('true');
    buttonNamed(app.root, 'Unsnooze')?.click();
    await flush();
    expect(app.call).toHaveBeenCalledWith('mail.unsnooze', { id: 9 });
    expect(listed(app.root)).toEqual([]);
    expect(app.root.querySelector('.mail-undo-text')?.textContent).toBe(
      'Back in the inbox.',
    );
  });

  it('lists scheduled mail with Send now, Edit and Cancel', async () => {
    const app = setUp();
    void app.view.show();
    await flush();
    row(app.root, 'scheduled')?.click();
    await flush();
    const item = app.root.querySelector<HTMLElement>('.mail-scheduled-item');
    expect(item?.getAttribute('aria-label')).toMatch(
      /^Plans, To bo@example\.com, Goes out /,
    );
    buttonNamed(app.root, 'Send now')?.click();
    buttonNamed(app.root, 'Send now?')?.click();
    await flush();
    expect(app.call).toHaveBeenCalledWith('mail.sendScheduled', {
      id: '00000000-0000-4000-8000-000000000007',
    });
    expect(app.root.querySelector('.mail-triage-note')?.textContent).toBe(
      'Sent “Plans”.',
    );
    await flush();
    expect(app.root.querySelector('.mail-scheduled-item')).toBeNull();
    expect(app.root.querySelector('.empty-state')?.textContent).toContain(
      'Nothing is scheduled.',
    );
  });

  it('keeps Send now armed and the list in place through a redraw', async () => {
    const app = setUp();
    void app.view.show();
    await flush();
    row(app.root, 'scheduled')?.click();
    await flush();
    buttonNamed(app.root, 'Send now')?.click();
    app.emit({ type: 'event', event: 'mail.changed', data: { status: READY } });
    await flush();
    await flush();
    expect(buttonNamed(app.root, 'Send now?')).toBeDefined();
    expect(app.root.textContent).not.toContain('no longer on the mail server');
    expect(
      app.root.querySelector('.mail-scheduled')?.hasAttribute('hidden'),
    ).toBe(false);
  });

  it('opens a scheduled new mail as a draft on Edit', async () => {
    const app = setUp();
    void app.view.show();
    await flush();
    row(app.root, 'scheduled')?.click();
    await flush();
    buttonNamed(app.root, 'Edit')?.click();
    await flush();
    await flush();
    expect(app.call).toHaveBeenCalledWith('mail.unschedule', {
      id: '00000000-0000-4000-8000-000000000007',
    });
    const compose = app.root.querySelector<HTMLElement>('.mail-compose');
    expect(compose?.hidden).toBe(false);
    expect(
      compose?.querySelector<HTMLInputElement>('#mail-compose-subject')?.value,
    ).toBe('Plans');
  });

  it('says what a scheduled mail is waiting for, or why it failed', () => {
    const now = new Date('2026-12-10T09:00:00.000Z');
    expect(
      scheduledState(
        scheduledMail({
          state: 'failed',
          error: 'Server down.',
          retrying: true,
        }),
        now,
      ),
    ).toBe('Not sent: Server down. Ariadne tries again soon.');
    expect(
      scheduledState(
        scheduledMail({ sendAt: '2026-12-10T08:00:00.000Z' }),
        now,
      ),
    ).toBe('Goes out at the next check');
    expect(scheduledState(scheduledMail({ state: 'sending' }), now)).toBe(
      'Sending…',
    );
  });

  it('says when scheduled mail went out late or failed', async () => {
    const sent = {
      subject: 'Plans',
      to: 'bo@example.com',
      sendAt: '2026-12-10T08:00:00.000Z',
      late: true,
    };
    expect(sentLaterText(sent)).toBe(
      'Scheduled mail “Plans” went out late to bo@example.com: Ariadne was closed at its time.',
    );
    expect(sentLaterText({ ...sent, late: false, error: 'No.' })).toBe(
      'Scheduled mail “Plans” was not sent: No.',
    );
    const app = setUp();
    void app.view.show();
    await flush();
    app.emit({ type: 'event', event: 'mail.sentLater', data: sent });
    expect(app.root.querySelector('.mail-triage-note')?.textContent).toBe(
      sentLaterText(sent),
    );
  });
});
