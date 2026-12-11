// @vitest-environment happy-dom
import type {
  HostEvent,
  MailConversation,
  MailConversationSummary,
  MailFolder,
  MailStatus,
} from '@ariadne/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  folderCount,
  folderLabel,
  loadingText,
  moreText,
} from './folder-list.ts';
import { createMailView, type MailViewOptions } from './mail-view.ts';
import {
  mailFolders,
  mailItem,
  mailMessage,
  mailRow,
} from './mail-test-setup.ts';
import { whoLine } from './inbox-list.ts';
import { moveChoices } from './move-menu.ts';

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

/** The inbox holds 1 and 2; Archive (folder 4) holds 40; Cave (7) holds 70. */
const LISTS: Record<string, MailConversationSummary[]> = {
  inbox: [mailRow(1), mailRow(2)],
  'folder:4': [mailRow(40, { folder: 'folder:4', seen: true })],
  'folder:7': [mailRow(70, { folder: 'folder:7' })],
};

const folderOf = (id: number): MailFolder =>
  id >= 70 ? 'folder:7' : id >= 40 ? 'folder:4' : 'inbox';

function setUp() {
  const root = document.createElement('section');
  document.body.replaceChildren(root);
  const listeners: ((event: HostEvent) => void)[] = [];
  let folders = mailFolders();
  let openFolder: () => Promise<unknown> = () =>
    Promise.resolve({ listed: 100, total: 250 });
  const call = vi.fn((method: string, params?: Record<string, unknown>) => {
    switch (method) {
      case 'mail.status':
      case 'mail.sync':
        return Promise.resolve(READY);
      case 'mail.list':
        return Promise.resolve(
          LISTS[(params?.['folder'] as string | undefined) ?? 'inbox'] ?? [],
        );
      case 'mail.folders':
        return Promise.resolve(folders);
      case 'mail.openFolder':
        return openFolder();
      case 'mail.drafts':
        return Promise.resolve([]);
      case 'mail.conversation': {
        const id = params?.['id'] as number;
        const answer: MailConversation = {
          id,
          folder: folderOf(id),
          subject: `Subject ${id}`,
          messages: [mailItem(id, { folder: folderOf(id) })],
          replyTo: id,
        };
        return Promise.resolve(answer);
      }
      case 'mail.get':
        return Promise.resolve(mailMessage(params?.['id'] as number));
      case 'mail.move':
        return Promise.resolve({
          folder: 'Cave',
          undoable: true,
          moved: 1,
          left: 0,
        });
      case 'mail.snoozed':
      case 'mail.scheduled':
        return Promise.resolve([]);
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
    failFolder: (error: Error) => (openFolder = () => Promise.reject(error)),
    setFolders: (next: typeof folders) => (folders = next),
    emit: (status: MailStatus) =>
      listeners.forEach((listener) =>
        listener({
          type: 'event',
          event: 'mail.changed',
          data: { status },
        }),
      ),
  };
}

const folderRow = (root: HTMLElement, key: string) =>
  root.querySelector<HTMLButtonElement>(`button[data-folder="${key}"]`);
const listed = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('.mail-item')].map((row) =>
    Number(row.dataset['mailId']),
  );
const press = (target: HTMLElement, key: string) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

describe('mail folders', () => {
  beforeEach(() => document.body.replaceChildren());

  it('counts unread mail, and every draft in Drafts', () => {
    const [inbox, drafts] = mailFolders();
    if (!inbox || !drafts) throw new Error('no folders');
    expect(folderCount(inbox, 3)).toBe(1);
    expect(folderCount(drafts, 3)).toBe(4);
    expect(folderLabel(drafts, 3)).toBe('Drafts, 4 drafts');
    expect(folderLabel({ ...inbox, unread: 0 }, 0)).toBe('Inbox');
    expect(moreText({ listed: 100, total: 250 })).toEqual({
      text: 'Showing the newest 100 of 250 messages.',
      more: true,
    });
    expect(moreText({ listed: 250, total: 250 }).more).toBe(false);
    // Ariadne keeps 5,000 of a folder: no more pages, and the foot says why.
    expect(moreText({ listed: 5000, total: 9000 })).toEqual({
      text: 'Showing the newest 5,000 of 9,000 messages. Older mail stays on the server; your mail app can show it.',
      more: false,
    });
    expect(
      loadingText('Archive', { folder: 'folder:4', done: 100, of: 2500 }),
    ).toBe('Reading Archive from the server… 100 of 2,500');
  });

  it('names whom mail went to in Sent and Drafts', () => {
    const row = mailRow(5, {
      people: [{ name: 'Me', address: 'me@example.com' }],
      recipients: 'Bob <bob@example.com>',
    });
    expect(whoLine(row, 'me@example.com', true)).toBe(
      'To: Bob <bob@example.com>',
    );
    expect(whoLine(row, 'me@example.com', false)).toBe('me');
  });

  it('offers every folder but its own to move to, the user’s own after a line', () => {
    const choices = moveChoices(mailFolders(), 'inbox');
    expect(choices.map((choice) => choice.label)).toEqual([
      'Drafts',
      'Sent',
      'Archive',
      'Trash',
      '  Cave',
    ]);
    expect(choices.at(-1)?.separator).toBe(true);
  });

  it('lists the folders beside the inbox, a parent that holds only folders as a label', async () => {
    const app = setUp();
    void app.view.show();
    await flush();
    const inbox = folderRow(app.root, 'inbox');
    expect(inbox?.getAttribute('aria-current')).toBe('true');
    expect(inbox?.getAttribute('aria-label')).toBe('Inbox, 1 unread');
    expect(folderRow(app.root, 'folder:6')).toBeNull();
    expect(app.root.querySelector('.mail-folder-parent')?.textContent).toBe(
      'Projects',
    );
    expect(
      folderRow(app.root, 'folder:7')?.style.getPropertyValue('--depth'),
    ).toBe('1');
    expect(listed(app.root)).toEqual([1, 2]);
  });

  it('opens a folder: its kept mail at once, then reads it from the server and pages in more', async () => {
    const app = setUp();
    void app.view.show();
    await flush();
    folderRow(app.root, 'folder:4')?.click();
    await flush();
    expect(app.call).toHaveBeenCalledWith('mail.list', { folder: 'folder:4' });
    expect(app.call).toHaveBeenCalledWith('mail.openFolder', { id: 4 });
    expect(listed(app.root)).toEqual([40]);
    expect(app.root.querySelector('.mail-folder-title')?.textContent).toBe(
      'Archive',
    );
    expect(folderRow(app.root, 'folder:4')?.getAttribute('aria-current')).toBe(
      'true',
    );
    const foot = app.root.querySelector<HTMLElement>('.mail-folder-foot');
    expect(foot?.hidden).toBe(false);
    expect(foot?.textContent).toContain('newest 100 of 250');
    foot?.querySelector('button')?.click();
    await flush();
    expect(app.call).toHaveBeenCalledWith('mail.openFolder', {
      id: 4,
      more: true,
    });
    // The inbox's drafts list stays with the inbox.
    folderRow(app.root, 'inbox')?.click();
    await flush();
    expect(listed(app.root)).toEqual([1, 2]);
  });

  it('says how far a folder got from the server, and why it could not be read', async () => {
    const app = setUp();
    void app.view.show();
    await flush();
    app.failFolder(new Error('The server is busy.'));
    folderRow(app.root, 'folder:7')?.click();
    app.emit({ ...READY, loading: { folder: 'folder:7', done: 0, of: 300 } });
    const progress = () =>
      app.root.querySelector<HTMLElement>('.mail-folder-progress');
    expect(progress()?.textContent).toBe(
      'Reading Cave from the server… 0 of 300',
    );
    await flush();
    expect(progress()?.textContent).toBe(
      'Cave could not be read: The server is busy.',
    );
    expect(progress()?.dataset['problem']).toBe('true');
  });

  it('goes back to the inbox when the folder shown goes from the server', async () => {
    const app = setUp();
    void app.view.show();
    await flush();
    app.setFolders(mailFolders().filter((folder) => folder.id !== 7));
    folderRow(app.root, 'folder:7')?.click();
    await flush();
    await flush();
    expect(listed(app.root)).toEqual([1, 2]);
    expect(folderRow(app.root, 'folder:7')).toBeNull();
    expect(app.root.querySelector('.mail-folder-progress')?.textContent).toBe(
      'Cave is no longer on the mail server.',
    );
  });

  it('goes to the folder of a conversation opened from search, and keeps it open', async () => {
    const app = setUp();
    void app.view.show(40);
    await flush();
    await flush();
    expect(folderRow(app.root, 'folder:4')?.getAttribute('aria-current')).toBe(
      'true',
    );
    expect(listed(app.root)).toEqual([40]);
    expect(app.root.querySelector('.mail-subject')?.textContent).toBe(
      'Subject 40',
    );
    // In the archive there is nothing to archive it to.
    const buttons = [
      ...app.root.querySelectorAll<HTMLButtonElement>('.mail-tools button'),
    ].map((b) => b.textContent);
    expect(buttons).not.toContain('Archive');
    expect(buttons).toContain('Delete');
  });

  it('moves the open conversation to a folder from Move to…, which V opens', async () => {
    const app = setUp();
    void app.view.show(1);
    await flush();
    const menu = () => app.root.querySelector<HTMLElement>('.mail-move-menu');
    expect(menu()?.hidden).toBe(true);
    expect(menu()?.getAttribute('aria-label')).toBe('Move to');
    press(
      app.root.querySelector<HTMLElement>('.mail-pane') as HTMLElement,
      'v',
    );
    expect(menu()?.hidden).toBe(false);
    const cave = [
      ...(menu()?.querySelectorAll<HTMLElement>('.menu-item') ?? []),
    ].find((item) => item.textContent?.trim() === 'Cave');
    cave?.click();
    await flush();
    expect(app.call).toHaveBeenCalledWith('mail.move', {
      id: 1,
      to: { folder: 7 },
    });
    expect(app.root.querySelector('.mail-undo-text')?.textContent).toBe(
      'Moved “Subject 1” to Cave.',
    );
  });

  it('opens a row’s conversation and Move to… with V on the row', async () => {
    const app = setUp();
    void app.view.show();
    await flush();
    const row = app.root.querySelector<HTMLElement>(
      '.mail-item[data-mail-id="2"]',
    );
    press(row as HTMLElement, 'v');
    await flush();
    expect(app.call).toHaveBeenCalledWith('mail.conversation', { id: 2 });
    expect(app.root.querySelector<HTMLElement>('.mail-move-menu')?.hidden).toBe(
      false,
    );
  });
});
