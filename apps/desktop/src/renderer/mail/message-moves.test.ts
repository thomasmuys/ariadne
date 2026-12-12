// @vitest-environment happy-dom
import type {
  HostEvent,
  MailConversationSummary,
  MailStatus,
} from '@ariadne/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMailView, type MailViewOptions } from './mail-view.ts';
import {
  mailFolders,
  mailItem,
  mailMessage,
  mailRow,
} from './mail-test-setup.ts';
import { mailKeyAct, movedText, nextAfter } from './message-moves.ts';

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

const summary = (id: number, seen = true) => mailRow(id, { seen });
const message = (id: number) => mailMessage(id, { text: 'Hello' });

const flush = () => new Promise((resolve) => setTimeout(resolve));

function setUp(moveAnswer: () => Promise<unknown>) {
  const root = document.createElement('section');
  document.body.replaceChildren(root);
  let list = [summary(1), summary(2), summary(3)];
  const listeners: ((event: HostEvent) => void)[] = [];
  const onError = vi.fn();
  const call = vi.fn((method: string, params?: { id: number }) => {
    switch (method) {
      case 'mail.status':
      case 'mail.sync':
        return Promise.resolve(READY);
      case 'mail.list':
        return Promise.resolve(list);
      case 'mail.conversation': {
        const id = params?.id ?? 0;
        return Promise.resolve({
          id,
          folder: 'inbox',
          subject: `Subject ${id}`,
          messages: [mailItem(id)],
          replyTo: id,
        });
      }
      case 'mail.get':
        return Promise.resolve(message(params?.id ?? 0));
      case 'mail.move':
        return moveAnswer();
      case 'mail.undoMove':
        return Promise.resolve({ id: params?.id ?? null });
      case 'mail.folders':
        return Promise.resolve(mailFolders());
      case 'mail.openFolder':
        return Promise.resolve({ listed: 0, total: 0 });
      case 'mail.markUnread':
        return Promise.resolve(null);
      case 'mail.snoozed':
      case 'mail.scheduled':
        return Promise.resolve([]);
      default:
        return Promise.reject(new Error(method));
    }
  });
  const api = {
    call,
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
    onError,
  });
  return {
    root,
    view,
    call,
    onError,
    setList: (next: MailConversationSummary[]) => (list = next),
    emit: (event: HostEvent) =>
      listeners.forEach((listener) => listener(event)),
  };
}

const ids = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('.mail-item')].map((row) =>
    Number(row.dataset['mailId']),
  );
const row = (root: HTMLElement, id: number) =>
  root.querySelector<HTMLElement>(`.mail-item[data-mail-id="${id}"]`);
const press = (target: HTMLElement, key: string) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
const undoBar = (root: HTMLElement) =>
  root.querySelector<HTMLElement>('.mail-undo');

describe('message moves', () => {
  beforeEach(() => document.body.replaceChildren());

  it('reads E, Delete, U and Ctrl+U, but not in a field or with Ctrl otherwise', () => {
    const key = (init: KeyboardEventInit, target?: HTMLElement) => {
      const event = new KeyboardEvent('keydown', init);
      if (target) Object.defineProperty(event, 'target', { value: target });
      return mailKeyAct(event);
    };
    expect(key({ key: 'e' })).toBe('archive');
    expect(key({ key: 'E' })).toBe('archive');
    expect(key({ key: 'Delete' })).toBe('trash');
    expect(key({ key: 'u' })).toBe('unread');
    expect(key({ key: 'x' })).toBeUndefined();
    expect(key({ key: 'constructor' })).toBeUndefined();
    expect(key({ key: 'e', ctrlKey: true })).toBeUndefined();
    expect(key({ key: 'u', ctrlKey: true })).toBe('unsubscribe');
    expect(key({ key: 'u', metaKey: true })).toBe('unsubscribe');
    expect(key({ key: 'U', ctrlKey: true, shiftKey: true })).toBeUndefined();
    expect(key({ key: 'u', ctrlKey: true, altKey: true })).toBeUndefined();
    expect(
      key({ key: 'e' }, document.createElement('textarea')),
    ).toBeUndefined();
  });

  it('moves to the message below, else the one above', () => {
    const list = [summary(1), summary(2), summary(3)];
    expect(nextAfter(list, 1)).toBe(2);
    expect(nextAfter(list, 3)).toBe(2);
    expect(nextAfter([summary(1)], 1)).toBeUndefined();
    expect(
      movedText('archive', { folder: 'Archive', moved: 1, left: 0 }, 'Hi'),
    ).toBe('Archived “Hi”.');
    expect(
      movedText('archive', { folder: 'Archive', moved: 3, left: 0 }, 'Hi'),
    ).toBe('Archived “Hi” (3 messages).');
    expect(
      movedText('trash', { folder: 'Deleted Items', moved: 1, left: 0 }, 'Hi'),
    ).toBe('Moved “Hi” to Deleted Items.');
    expect(
      movedText('archive', { folder: 'Archive', moved: 2, left: 1 }, 'Hi'),
    ).toBe(
      'Archived “Hi” (2 of 3 messages). The mail server kept the rest where they were.',
    );
  });

  it('archives the focused row with E, keeps the keyboard on the next row, and undoes', async () => {
    const app = setUp(() =>
      Promise.resolve({ folder: 'Archive', undoable: true, moved: 1, left: 0 }),
    );
    void app.view.show();
    await flush();
    row(app.root, 1)?.focus();
    let finish = (): void => undefined;
    app.call.mockImplementationOnce(
      () =>
        new Promise(
          (resolve) =>
            (finish = () =>
              resolve({
                folder: 'Archive',
                undoable: true,
                moved: 1,
                left: 0,
              })),
        ),
    );
    press(row(app.root, 1) as HTMLElement, 'e');
    expect(ids(app.root)).toEqual([2, 3]);
    expect(document.activeElement).toBe(row(app.root, 2));
    expect(app.call).toHaveBeenCalledWith('mail.move', {
      id: 1,
      to: 'archive',
    });
    // A list answer from before the host took it out: it stays out.
    app.emit({ type: 'event', event: 'mail.changed', data: { status: READY } });
    await flush();
    expect(ids(app.root)).toEqual([2, 3]);
    app.setList([summary(2), summary(3)]);
    finish();
    await flush();
    expect(ids(app.root)).toEqual([2, 3]);
    expect(undoBar(app.root)?.hidden).toBe(false);
    expect(undoBar(app.root)?.textContent).toContain('Archived “Subject 1”.');
    // Screen readers hear it from a status line filled once it shows.
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(
      app.root.querySelector('[role="status"].visually-hidden')?.textContent,
    ).toBe('Archived “Subject 1”.');

    const undo = [...app.root.querySelectorAll('button')].find(
      (b) => b.textContent === 'Undo',
    );
    app.setList([summary(1), summary(2), summary(3)]);
    undo?.click();
    await flush();
    await flush();
    expect(app.call).toHaveBeenCalledWith('mail.undoMove', { id: 1 });
    expect(undoBar(app.root)?.hidden).toBe(true);
    expect(ids(app.root)).toEqual([1, 2, 3]);
  });

  it('deletes the open message from the reader and opens the next', async () => {
    const app = setUp(() =>
      Promise.resolve({
        folder: 'Deleted Items',
        undoable: false,
        moved: 1,
        left: 0,
      }),
    );
    app.setList([summary(1), summary(2)]);
    void app.view.show(2);
    await flush();
    const remove = [...app.root.querySelectorAll('button')].find(
      (b) => b.textContent === 'Delete',
    );
    expect(remove?.title).toContain('(Delete)');
    app.setList([summary(1)]);
    remove?.click();
    await flush();
    expect(app.call).toHaveBeenCalledWith('mail.move', { id: 2, to: 'trash' });
    expect(app.root.querySelector('.mail-subject')?.textContent).toBe(
      'Subject 1',
    );
    expect(undoBar(app.root)?.textContent).toContain(
      'Moved “Subject 2” to Deleted Items.',
    );
    // Not found again without a UID or Message-ID: no Undo to offer.
    expect(
      undoBar(app.root)?.querySelector<HTMLElement>('button')?.hidden,
    ).toBe(true);
    // The palette's commands act on the open message.
    expect(app.view.canAct()).toBe(true);
  });

  it('puts the message back and says why when the server refuses', async () => {
    const app = setUp(() =>
      Promise.reject(new Error('This account has no Trash folder')),
    );
    void app.view.show();
    await flush();
    row(app.root, 2)?.focus();
    press(row(app.root, 2) as HTMLElement, 'Delete');
    expect(ids(app.root)).toEqual([1, 3]);
    await flush();
    expect(app.onError).toHaveBeenCalled();
    expect(ids(app.root)).toEqual([1, 2, 3]);
    expect(undoBar(app.root)?.hidden).toBe(true);
  });

  it('ignores a held key, so one press moves one message', async () => {
    const app = setUp(() =>
      Promise.resolve({ folder: 'Archive', undoable: true, moved: 1, left: 0 }),
    );
    void app.view.show();
    await flush();
    const target = row(app.root, 1) as HTMLElement;
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'e', repeat: true, bubbles: true }),
    );
    expect(app.call).not.toHaveBeenCalledWith('mail.move', expect.anything());
  });

  it('keeps a message marked unread over an older list answer', async () => {
    const app = setUp(() =>
      Promise.resolve({ folder: 'Archive', undoable: true, moved: 1, left: 0 }),
    );
    void app.view.show();
    await flush();
    press(row(app.root, 1) as HTMLElement, 'u');
    // The host's list still says read: the mark stays until it catches up.
    app.emit({ type: 'event', event: 'mail.changed', data: { status: READY } });
    await flush();
    expect(row(app.root, 1)?.dataset['seen']).toBe('false');
  });

  it('marks a message unread with U at once', async () => {
    const app = setUp(() =>
      Promise.resolve({ folder: 'Archive', undoable: true, moved: 1, left: 0 }),
    );
    void app.view.show(1);
    await flush();
    expect(row(app.root, 1)?.dataset['seen']).toBe('true');
    press(row(app.root, 1) as HTMLElement, 'u');
    expect(row(app.root, 1)?.dataset['seen']).toBe('false');
    expect(app.call).toHaveBeenCalledWith('mail.markUnread', { id: 1 });
    // The reply box's keys are the user's typing, not commands.
    const typing = document.createElement('textarea');
    app.root.querySelector('.mail-pane')?.append(typing);
    press(typing, 'e');
    expect(app.call).not.toHaveBeenCalledWith('mail.move', expect.anything());
  });
});
