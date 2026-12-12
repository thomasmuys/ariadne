// @vitest-environment happy-dom
import type {
  HostEvent,
  MailConversationSummary,
  MailMessage,
  MailStatus,
  MailUnsubscribeOffer,
} from '@ariadne/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMailView, type MailViewOptions } from './mail-view.ts';
import {
  mailFolders,
  mailItem,
  mailMessage,
  mailRow,
} from './mail-test-setup.ts';
import { MAX_ARCHIVED_AT_ONCE, sentBy } from './unsubscribe-acts.ts';

const READY: MailStatus = {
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

const NEWS = { name: 'Weekly News', address: 'news@news.example' };
const flush = () => new Promise((resolve) => setTimeout(resolve));

const offer = (
  via: MailUnsubscribeOffer['via'],
  target = via === 'mail' ? 'off@news.example' : 'https://news.example/u',
): MailUnsubscribeOffer => ({
  via,
  target,
  key: 'list:weekly.example',
  messageId: 1,
  from: NEWS,
});

function setUp({
  unsubscribe = null,
  refuse,
}: {
  unsubscribe?: MailUnsubscribeOffer | null;
  refuse?: string;
} = {}) {
  const root = document.createElement('section');
  document.body.replaceChildren(root);
  let list: MailConversationSummary[] = [
    mailRow(1, { from: NEWS, seen: true }),
    mailRow(2, { seen: true }),
    mailRow(3, {
      from: { name: '', address: 'NEWS@news.example' },
      seen: true,
    }),
  ];
  const message = (id: number): MailMessage =>
    mailMessage(id, {
      from: id === 2 ? mailRow(2).from : NEWS,
      unsubscribe: unsubscribe && id !== 2 ? { ...unsubscribe } : null,
    });
  const call = vi.fn((method: string, params?: { id: number }) => {
    const id = params?.id ?? 0;
    switch (method) {
      case 'mail.status':
      case 'mail.sync':
        return Promise.resolve(READY);
      case 'mail.list':
        return Promise.resolve(list);
      case 'mail.conversation':
        return Promise.resolve({
          id,
          folder: 'inbox',
          subject: `Subject ${id}`,
          messages: [mailItem(id, { from: message(id).from })],
          replyTo: id,
        });
      case 'mail.get':
        return Promise.resolve(message(id));
      case 'mail.unsubscribeOptions':
        return Promise.resolve(unsubscribe);
      case 'mail.unsubscribe':
        return refuse
          ? Promise.reject(new Error(refuse))
          : Promise.resolve({
              ...unsubscribe,
              unsubscribedAt: '2026-12-11T12:00:00Z',
            });
      case 'mail.move':
        list = list.filter((row) => row.id !== id);
        return Promise.resolve({
          folder: 'Archive',
          undoable: true,
          moved: 1,
          left: 0,
        });
      case 'mail.undoMove':
        return Promise.resolve({ id });
      case 'mail.folders':
        return Promise.resolve(mailFolders());
      case 'mail.openFolder':
        return Promise.resolve({ listed: 0, total: 0 });
      case 'mail.snoozed':
      case 'mail.scheduled':
        return Promise.resolve([]);
      default:
        return Promise.reject(new Error(method));
    }
  });
  const openWebLink = vi.fn(() => Promise.resolve());
  const listeners: ((event: HostEvent) => void)[] = [];
  const api = {
    call,
    openWebLink,
    onHostEvent: (listener: (event: HostEvent) => void) => {
      listeners.push(listener);
      return () => undefined;
    },
  } as unknown as MailViewOptions['api'];
  const view = createMailView({
    root,
    api,
    openTask: vi.fn(),
    aiChoice: () => ({ provider: 'claude', model: 'claude-haiku-5-5' }),
    search: vi.fn(),
    pages: () => [],
    project: () => undefined,
    onPageCreated: vi.fn(),
    openPage: vi.fn(),
    onError: vi.fn(),
  });
  const emit = (event: HostEvent) =>
    listeners.forEach((listener) => listener(event));
  return { root, view, call, openWebLink, emit };
}

const buttonNamed = (root: HTMLElement, name: string) =>
  [...root.querySelectorAll('button')].find(
    (b) => b.textContent === name && !b.hidden,
  );
const bar = (root: HTMLElement) =>
  root.querySelector<HTMLElement>('.mail-undo');
const ids = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('.mail-item')].map((row) =>
    Number(row.dataset['mailId']),
  );
const settle = async () => {
  for (let i = 0; i < 6; i++) await flush();
};

describe('unsubscribe', () => {
  beforeEach(() => document.body.replaceChildren());

  it('finds the sender’s conversations by address, whatever its case', () => {
    const rows = [
      mailRow(1, { from: NEWS }),
      mailRow(2),
      mailRow(3, { from: { name: '', address: 'News@NEWS.example' } }),
    ];
    expect(sentBy(rows, NEWS)).toEqual([1, 3]);
    const many = Array.from({ length: MAX_ARCHIVED_AT_ONCE + 5 }, (_, at) =>
      mailRow(at + 1, { from: NEWS }),
    );
    expect(sentBy(many, NEWS)).toHaveLength(MAX_ARCHIVED_AT_ONCE);
  });

  it('shows no button for mail without the header', async () => {
    const app = setUp();
    void app.view.show(2);
    await settle();
    expect(app.view.canAct('unsubscribe')).toBe(false);
    expect(app.root.querySelector('.mail-card-content')).not.toBeNull();
    expect(buttonNamed(app.root, 'Unsubscribe')).toBeUndefined();
  });

  it('updates the open card and command when another window unsubscribes', async () => {
    const app = setUp({ unsubscribe: offer('mail') });
    void app.view.show(1);
    await settle();
    const stopped = (key: string) =>
      app.emit({
        type: 'event',
        event: 'mail.unsubscribed',
        data: { key, unsubscribedAt: '2026-12-11T12:00:00Z' },
      });
    stopped('list:daily.example');
    expect(app.view.canAct('unsubscribe')).toBe(true);
    stopped('list:weekly.example');
    expect(app.view.canAct('unsubscribe')).toBe(false);
    expect(buttonNamed(app.root, 'Unsubscribe')).toBeUndefined();
    expect(app.root.querySelector('.mail-card-content')?.textContent).toMatch(
      /Unsubscribed on .*2026/,
    );
  });

  it('shows the saved date without a button or command on reopening', async () => {
    const app = setUp({
      unsubscribe: { ...offer('mail'), unsubscribedAt: '2026-12-11T12:00:00Z' },
    });
    void app.view.show(1);
    await settle();
    expect(app.root.querySelector('.mail-card-content')?.textContent).toMatch(
      /Unsubscribed on .*2026/,
    );
    expect(buttonNamed(app.root, 'Unsubscribe')).toBeUndefined();
    expect(app.view.canAct('unsubscribe')).toBe(false);
    app.view.act('unsubscribe');
    await settle();
    expect(bar(app.root)?.textContent).toContain('already unsubscribed');
    expect(app.call).not.toHaveBeenCalledWith(
      'mail.unsubscribe',
      expect.anything(),
    );
  });

  it('says so when Ctrl+U finds no unsubscribe link', async () => {
    const app = setUp();
    void app.view.show(2);
    await settle();
    app.view.act('unsubscribe');
    await settle();
    expect(bar(app.root)?.textContent).toContain(
      'This mail has no unsubscribe link.',
    );
    expect(app.call).not.toHaveBeenCalledWith(
      'mail.unsubscribe',
      expect.anything(),
    );
  });

  it('unsubscribes in one press, then archives the sender’s mail with undo', async () => {
    const app = setUp({ unsubscribe: offer('one-click') });
    void app.view.show(1);
    await settle();
    const unsubscribe = buttonNamed(app.root, 'Unsubscribe');
    expect(app.view.canAct('unsubscribe')).toBe(true);
    expect(unsubscribe?.title).toContain('with one click');
    expect(unsubscribe?.title).toContain('Ctrl+U');
    unsubscribe?.click();
    expect(unsubscribe?.textContent).toBe('Unsubscribing…');
    unsubscribe?.click();
    await settle();
    expect(
      app.call.mock.calls.filter(([method]) => method === 'mail.unsubscribe'),
    ).toEqual([['mail.unsubscribe', { id: 1 }]]);
    expect(app.view.canAct('unsubscribe')).toBe(false);
    expect(app.root.querySelector('.mail-card-content')?.textContent).toContain(
      'Unsubscribed',
    );
    expect(bar(app.root)?.textContent).toContain(
      'Unsubscribed from Weekly News on their site. Archive their 2 conversations in the inbox?',
    );

    buttonNamed(app.root, 'Archive them')?.click();
    expect(ids(app.root)).toEqual([2]);
    await settle();
    expect(app.call).toHaveBeenCalledWith('mail.move', {
      id: 1,
      to: 'archive',
    });
    expect(app.call).toHaveBeenCalledWith('mail.move', {
      id: 3,
      to: 'archive',
    });
    expect(bar(app.root)?.textContent).toContain(
      'Archived 2 conversations from Weekly News.',
    );
    buttonNamed(app.root, 'Undo')?.click();
    await settle();
    expect(app.call).toHaveBeenCalledWith('mail.undoMove', { id: 1 });
    expect(app.call).toHaveBeenCalledWith('mail.undoMove', { id: 3 });
    expect(bar(app.root)?.textContent).toContain(
      'Put 2 conversations back in the inbox.',
    );
  });

  it('opens a web page only once the user presses Open site', async () => {
    const app = setUp({
      unsubscribe: offer('web', 'https://news.example/page'),
    });
    void app.view.show(1);
    await settle();
    buttonNamed(app.root, 'Unsubscribe')?.click();
    await settle();
    expect(app.openWebLink).not.toHaveBeenCalled();
    expect(bar(app.root)?.textContent).toContain(
      'Weekly News only takes unsubscribes on their web page, news.example.',
    );
    expect(buttonNamed(app.root, 'Unsubscribe')?.textContent).toBe(
      'Unsubscribe',
    );
    buttonNamed(app.root, 'Open site')?.click();
    expect(app.openWebLink).toHaveBeenCalledWith('https://news.example/page');
    expect(app.call).not.toHaveBeenCalledWith(
      'mail.unsubscribe',
      expect.anything(),
    );
  });

  it('says what went wrong and lets the user press again', async () => {
    const app = setUp({
      unsubscribe: offer('mail'),
      refuse: 'smtp.example refused to send to that address.',
    });
    void app.view.show(1);
    await settle();
    const unsubscribe = buttonNamed(app.root, 'Unsubscribe');
    expect(unsubscribe?.title).toContain('unsubscribe mail');
    unsubscribe?.click();
    await settle();
    expect(bar(app.root)?.textContent).toContain(
      'smtp.example refused to send to that address.',
    );
    expect(unsubscribe?.textContent).toBe('Unsubscribe');
    expect(unsubscribe?.getAttribute('aria-disabled')).toBeNull();
  });

  it('asks first from a key or command, with the keyboard on Unsubscribe', async () => {
    const app = setUp({ unsubscribe: offer('mail') });
    void app.view.show(1);
    await settle();
    app.view.act('unsubscribe');
    await settle();
    expect(bar(app.root)?.textContent).toContain(
      'Unsubscribe from Weekly News by sending their list a mail?',
    );
    expect(app.call).not.toHaveBeenCalledWith(
      'mail.unsubscribe',
      expect.anything(),
    );
    const confirm = buttonNamed(app.root, 'Unsubscribe');
    expect(document.activeElement).toBe(bar(app.root)?.querySelector('button'));
    (document.activeElement as HTMLButtonElement).click();
    await settle();
    expect(app.call).toHaveBeenCalledWith('mail.unsubscribe', { id: 1 });
    expect(bar(app.root)?.textContent).toContain(
      'Unsubscribed from Weekly News by mail.',
    );
    // The offer to archive keeps the keyboard where the confirm was.
    expect(document.activeElement?.textContent).toBe('Archive them');
    expect(confirm).toBeDefined();
  });
});
