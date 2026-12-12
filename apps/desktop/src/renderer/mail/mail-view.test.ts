// @vitest-environment happy-dom
import type {
  HostEvent,
  MailConversation,
  MailConversationSummary,
  MailDraft,
  MailMessage,
  MailStatus,
} from '@ariadne/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMailView, type MailViewOptions } from './mail-view.ts';
import { mailFolders } from './mail-test-setup.ts';

const account = {
  host: 'imap.example.com',
  port: 993,
  user: 'me@example.com',
  smtp: { host: 'smtp.example.com', port: 465 },
  signIn: 'password' as const,
};
const READY: MailStatus = { account, state: 'ready', syncedAt: null };
const NONE: MailStatus = { account: null, state: 'none', syncedAt: null };

const summary = (
  id: number,
  subject: string,
  seen = false,
): MailConversationSummary => ({
  id,
  folder: 'inbox',
  from: { name: 'Ann Lee', address: 'ann@example.com' },
  subject,
  date: '2026-12-10T09:00:00.000Z',
  seen,
  triage: null,
  summary: null,
  replied: false,
  messageId: `<m${id}@example.com>`,
  count: 1,
  unread: seen ? 0 : 1,
  people: [{ name: 'Ann Lee', address: 'ann@example.com' }],
  messageIds: [`<m${id}@example.com>`],
});

/** A conversation of one message, as the host opens it. */
const conversation = (
  id: number,
  list: readonly MailConversationSummary[],
): MailConversation => {
  const row =
    list.find((each) => each.id === id) ?? summary(id, `Subject ${id}`);
  return {
    id,
    folder: 'inbox',
    subject: row.subject,
    messages: [{ ...row, recipients: 'me@example.com', drafted: false }],
    replyTo: id,
  };
};

const message = (
  id: number,
  overrides: Partial<MailMessage> = {},
): MailMessage => ({
  ...summary(id, `Subject ${id}`, true),
  folder: 'inbox',
  to: 'me@example.com',
  cc: '',
  text: '<b>not html</b>',
  html: null,
  remoteImages: false,
  truncated: false,
  unsubscribe: null,
  attachments: [],
  reply: {
    kind: 'reply',
    to: 'Ann Lee <ann@example.com>',
    cc: '',
    bcc: '',
    subject: `Re: Subject ${id}`,
    draft: null,
    replyTo: null,
    repliedAt: null,
    forwardedAt: null,
  },
  ...overrides,
});

const PAGE = {
  id: 'page-9',
  title: 'Invoices',
  parentId: null,
  projectId: 'project-1',
  position: 0,
  icon: null,
  isTemplate: false,
  updatedAt: '2026-12-10T10:00:00.000Z',
};

const flush = () => new Promise((resolve) => setTimeout(resolve));

const DRAFT_ID = '0c0d5a4e-8f53-4f5e-9a0e-5b8f3d2c1a00';

function setUp(
  initial: MailStatus,
  list: MailConversationSummary[] = [],
  drafts: MailDraft[] = [],
) {
  const root = document.createElement('section');
  document.body.replaceChildren(root);
  let status = initial;
  const listeners: ((event: HostEvent) => void)[] = [];
  let attach = () => Promise.resolve(null);
  let sendNew = () => Promise.resolve({ sentAt: '2026-12-10T10:00:00.000Z' });
  const gets = new Map<number, (message: MailMessage) => void>();
  const call = vi.fn((method: string, params?: object) => {
    switch (method) {
      case 'mail.status':
      case 'mail.sync':
        return Promise.resolve(status);
      case 'mail.list':
        return Promise.resolve(list);
      case 'mail.conversation':
        return Promise.resolve(
          conversation((params as { id: number } | undefined)?.id ?? 0, list),
        );
      case 'mail.get':
        return new Promise((resolve) =>
          gets.set((params as { id: number } | undefined)?.id ?? 0, resolve),
        );
      case 'mail.makeTask':
        return Promise.resolve({ taskId: 'task-1', key: 'T-7' });
      case 'mail.triage':
        return Promise.resolve({ triaged: 2, skipped: 1 });
      case 'mail.sendNew':
        return sendNew();
      case 'mail.folders':
        return Promise.resolve(mailFolders());
      case 'mail.openFolder':
        return Promise.resolve({ listed: 0, total: 0 });
      case 'mail.drafts':
        return Promise.resolve(drafts);
      case 'mail.saveNewDraft':
        return Promise.resolve({
          writtenBy: null,
          updatedAt: '2026-12-10T10:00:00.000Z',
          ...params,
          id: (params as { id?: string }).id ?? DRAFT_ID,
        });
      case 'mail.deleteDraft':
        return Promise.resolve(null);
      case 'pages.create':
        return Promise.resolve(PAGE);
      case 'mail.attachToPage':
        return attach();
      case 'mail.snoozed':
      case 'mail.scheduled':
        return Promise.resolve([]);
      default:
        return Promise.reject(new Error(method));
    }
  });
  const connectMail = vi.fn(() => {
    status = READY;
    return Promise.resolve(READY);
  });
  let finishMicrosoft = (): void => undefined;
  const signInWithMicrosoft = vi.fn(
    () =>
      new Promise<MailStatus>((resolve, reject) => {
        finishMicrosoft = () => {
          status = READY;
          resolve(READY);
        };
        cancelMicrosoft.mockImplementation(() => {
          reject(new Error('The Microsoft sign-in was cancelled.'));
          return Promise.resolve();
        });
      }),
  );
  const cancelMicrosoft = vi.fn(() => Promise.resolve());
  const api = {
    call,
    onHostEvent: (listener: (event: HostEvent) => void) => {
      listeners.push(listener);
      return () => undefined;
    },
    connectMail,
    signInWithMicrosoft,
    cancelMicrosoftSignIn: cancelMicrosoft,
    disconnectMail: vi.fn(() => Promise.resolve(NONE)),
  } as unknown as MailViewOptions['api'];
  const openTask = vi.fn();
  const onPageCreated = vi.fn();
  const search = vi.fn();
  const shown: (number | undefined)[] = [];
  const view = createMailView({
    root,
    api,
    openTask,
    aiChoice: () => ({ provider: 'claude', model: 'claude-haiku-5-5' }),
    search,
    pages: () => [],
    project: () => 'project-1',
    onPageCreated,
    openPage: vi.fn(),
    onShown: (id) => shown.push(id),
    onError: vi.fn(),
  });
  return {
    root,
    view,
    shown,
    call,
    connectMail,
    signInWithMicrosoft,
    cancelMicrosoft,
    finishMicrosoft: () => finishMicrosoft(),
    openTask,
    onPageCreated,
    search,
    failAttaching: () =>
      (attach = () => Promise.reject(new Error('bad_request: File is empty'))),
    gets,
    setList: (next: MailConversationSummary[]) => (list = next),
    failSending: () =>
      (sendNew = () => Promise.reject(new Error('The server said no.'))),
    /** Holds the next sends until the returned function is called. */
    holdSending: () => {
      let release = (): void => undefined;
      const held = new Promise<void>((resolve) => (release = resolve));
      sendNew = () => held.then(() => ({ sentAt: '2026-12-10T10:00:00.000Z' }));
      return () => release();
    },
    emit: (event: HostEvent) =>
      listeners.forEach((listener) => listener(event)),
  };
}

const rows = (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLButtonElement>('.mail-item'),
];

describe('Mail view', () => {
  beforeEach(() => document.body.replaceChildren());

  it('asks to connect an account first, and checks the form before sending', async () => {
    const app = setUp(NONE);
    void app.view.show();
    await flush();
    const form = app.root.querySelector('form') as HTMLFormElement;
    expect(form.hidden).toBe(false);
    expect(app.root.querySelector<HTMLElement>('.mail-columns')?.hidden).toBe(
      true,
    );
    form.requestSubmit();
    expect(
      app.root.querySelector('.mail-connect > .mail-form-status')?.textContent,
    ).toBe('Give the IMAP server, like imap.gmail.com.');
    expect(app.connectMail).not.toHaveBeenCalled();

    const host = app.root.querySelector('#mail-host') as HTMLInputElement;
    host.value = 'imap.gmail.com';
    host.dispatchEvent(new Event('input'));
    (app.root.querySelector('#mail-user') as HTMLInputElement).value =
      'me@example.com';
    const password = app.root.querySelector(
      '#mail-password',
    ) as HTMLInputElement;
    password.value = 'abcd efgh';
    form.requestSubmit();
    expect(password.value).toBe('');
    expect(app.connectMail).toHaveBeenCalledWith({
      account: {
        host: 'imap.gmail.com',
        port: 993,
        user: 'me@example.com',
        smtp: { host: 'smtp.gmail.com', port: 465 },
        signIn: 'password',
      },
      secret: 'abcd efgh',
    });
    await flush();
    expect(app.root.querySelector<HTMLElement>('.mail-columns')?.hidden).toBe(
      false,
    );
  });

  it('signs in with Microsoft in the browser, then shows the inbox', async () => {
    const app = setUp(NONE);
    void app.view.show();
    await flush();
    const signIn = [...app.root.querySelectorAll('button')].find(
      (b) => b.textContent === 'Sign in with Microsoft',
    );
    signIn?.click();
    signIn?.click();
    expect(app.signInWithMicrosoft).toHaveBeenCalledOnce();
    expect(app.root.textContent).toContain('Finish signing in in your browser');
    app.finishMicrosoft();
    await flush();
    expect(app.root.querySelector<HTMLElement>('.mail-columns')?.hidden).toBe(
      false,
    );
  });

  it('stops a Microsoft sign-in quietly when the view closes', async () => {
    const app = setUp(NONE);
    void app.view.show();
    await flush();
    [...app.root.querySelectorAll('button')]
      .find((b) => b.textContent === 'Sign in with Microsoft')
      ?.click();
    app.view.hide();
    expect(app.cancelMicrosoft).toHaveBeenCalledOnce();
    await flush();
    void app.view.show();
    await flush();
    expect(
      app.root.querySelector('.mail-microsoft .mail-form-status')?.textContent,
    ).toBe('');
  });

  it('asks a Microsoft account to sign in again from its own button', async () => {
    const outlook = {
      host: 'outlook.office365.com',
      port: 993,
      user: 'me@outlook.com',
      smtp: { host: 'smtp.office365.com', port: 587 },
      signIn: 'microsoft' as const,
    };
    const app = setUp({ account: outlook, state: 'locked', syncedAt: null });
    void app.view.show();
    await flush();
    expect(app.root.querySelector('.mail-problem')?.textContent).toContain(
      'sign in with Microsoft again',
    );
    [...app.root.querySelectorAll('button')]
      .find((b) => b.textContent === 'Connect again')
      ?.click();
    expect(document.activeElement?.textContent).toBe('Sign in with Microsoft');
    expect(app.root.querySelector<HTMLInputElement>('#mail-host')?.value).toBe(
      '',
    );
  });

  it('lists the inbox with unread mail marked and checks for new mail on show', async () => {
    const app = setUp(READY, [
      summary(2, 'New', false),
      summary(1, 'Old', true),
    ]);
    void app.view.show();
    await flush();
    expect(rows(app.root).map((row) => row.textContent)).toEqual([
      expect.stringContaining('New'),
      expect.stringContaining('Old'),
    ]);
    expect(rows(app.root)[0]?.getAttribute('aria-label')).toMatch(
      /^Unread, Ann Lee, New/,
    );
    expect(app.call).toHaveBeenCalledWith('mail.sync');
  });

  it('shows the message that was opened last, not one that answered late', async () => {
    const app = setUp(READY, [summary(2, 'New'), summary(1, 'Old')]);
    void app.view.show();
    await flush();
    rows(app.root)[0]?.click();
    await flush();
    rows(app.root)[1]?.click();
    await flush();
    app.gets.get(1)?.(message(1));
    // The first conversation's message answers after the second opened.
    app.gets.get(2)?.(message(2, { text: 'late' }));
    await flush();
    expect(app.root.querySelector('.mail-subject')?.textContent).toBe('Old');
    expect(app.root.querySelectorAll('.mail-card')).toHaveLength(1);
    // Text is shown as text, never as HTML.
    expect(app.root.querySelector('.mail-text')?.textContent).toBe(
      '<b>not html</b>',
    );
    expect(app.root.querySelector('.mail-pane b')).toBeNull();
  });

  it('opens the message it is shown with, as a link from a page does', async () => {
    const app = setUp(READY, [summary(2, 'New'), summary(1, 'Old')]);
    void app.view.show(1);
    await flush();
    app.gets.get(1)?.(message(1));
    await flush();
    expect(app.root.querySelector('.mail-subject')?.textContent).toBe('Old');
    expect(rows(app.root)[1]?.getAttribute('aria-current')).toBe('true');
  });

  it('says which conversation it shows, or none, for Recent', async () => {
    const app = setUp(READY, [summary(2, 'New'), summary(1, 'Old')]);
    const told = () => app.shown.filter((id) => id !== undefined);
    void app.view.show(1);
    expect(told()).toEqual([]);
    await flush();
    expect(told()).toEqual([1]);
    rows(app.root)[0]?.click();
    await flush();
    expect(told()).toEqual([1, 2]);
    // Shown again with it still open, the view says so again.
    app.view.hide();
    void app.view.show();
    expect(app.shown.at(-1)).toBe(2);
    // A new mail takes its place: none shows.
    app.view.compose();
    expect(app.shown.at(-1)).toBeUndefined();
  });

  it('shows HTML in a sandboxed frame and loads pictures only when asked', async () => {
    const app = setUp(READY, [summary(4, 'Newsletter')]);
    void app.view.show();
    await flush();
    rows(app.root)[0]?.click();
    await flush();
    app.gets.get(4)?.(message(4, { html: '<p>Hi</p>', remoteImages: true }));
    await flush();
    const frame = app.root.querySelector('iframe') as HTMLIFrameElement;
    expect(frame.getAttribute('sandbox')).toBe('');
    expect(frame.getAttribute('src')).toBe('ariadne-mail://message/4');
    const show = [...app.root.querySelectorAll('button')].find(
      (b) => b.textContent === 'Show images',
    );
    show?.click();
    expect(app.root.querySelector('iframe')?.getAttribute('src')).toBe(
      'ariadne-mail://message/4?images=1',
    );
    expect(app.root.querySelector('.mail-images-note')).toBeNull();
  });

  it('turns the open message into a task and offers to open it', async () => {
    const app = setUp(READY, [summary(5, 'Invoice')]);
    void app.view.show();
    await flush();
    rows(app.root)[0]?.click();
    await flush();
    app.gets.get(5)?.(message(5));
    await flush();
    [...app.root.querySelectorAll('button')]
      .find((b) => b.textContent === 'Make task')
      ?.click();
    await flush();
    expect(app.call).toHaveBeenCalledWith('mail.makeTask', { id: 5 });
    const open = [...app.root.querySelectorAll('button')].find(
      (b) => b.textContent === 'Open T-7',
    );
    open?.click();
    expect(app.openTask).toHaveBeenCalledWith('task-1');
  });

  it('shows a read or unread from another mail app once a later check lists it', async () => {
    const app = setUp(READY, [summary(1, 'Old', false)]);
    void app.view.show();
    await flush();
    rows(app.root)[0]?.click();
    // The list from before the open still says unread: the open wins.
    app.emit({ type: 'event', event: 'mail.changed', data: { status: READY } });
    app.gets.get(1)?.(message(1));
    await flush();
    expect(rows(app.root)[0]?.dataset['seen']).toBe('true');
    // Marked unread on the phone, then checked: the host's list wins.
    app.setList([summary(1, 'Old', false)]);
    app.emit({ type: 'event', event: 'mail.changed', data: { status: READY } });
    await flush();
    expect(rows(app.root)[0]?.dataset['seen']).toBe('false');
  });

  it('offers Check now for queued flags and loads bodies without a second read mark', async () => {
    const app = setUp({ ...READY, readChangesWaiting: true }, [
      summary(1, 'Old'),
    ]);
    await app.view.show();
    const problem = app.root.querySelector<HTMLElement>('.mail-problem');
    expect(problem?.textContent).toContain('Check now');
    expect(problem?.querySelector('button')?.hidden).toBe(true);
    rows(app.root)[0]?.click();
    await flush();
    expect(app.call).toHaveBeenCalledWith('mail.get', { id: 1, peek: true });
    app.emit({ type: 'event', event: 'mail.changed', data: { status: READY } });
    expect(problem?.hidden).toBe(true);
  });

  it('follows the host: new mail and errors show without a reload', async () => {
    const app = setUp(READY, [summary(1, 'Old')]);
    void app.view.show();
    await flush();
    app.setList([summary(2, 'Fresh'), summary(1, 'Old')]);
    app.emit({
      type: 'event',
      event: 'mail.changed',
      data: {
        status: {
          ...READY,
          state: 'error',
          error: 'Ariadne cannot find imap.example.com.',
        },
      },
    });
    await flush();
    expect(rows(app.root)).toHaveLength(2);
    const problem = app.root.querySelector<HTMLElement>('.mail-problem');
    expect(problem?.hidden).toBe(false);
    expect(problem?.textContent).toContain('cannot find');
  });

  it('triages with the chosen model and shows labels and summaries', async () => {
    const app = setUp(READY, [summary(1, 'Lunch?')]);
    void app.view.show();
    await flush();
    const triage = [...app.root.querySelectorAll('button')].find(
      (b) => b.textContent === 'Triage',
    );
    app.setList([
      {
        ...summary(1, 'Lunch?'),
        triage: 'needs_reply',
        summary: 'Ann asks about Friday.',
      },
    ]);
    triage?.click();
    expect(triage?.getAttribute('aria-disabled')).toBe('true');
    await flush();
    expect(app.call).toHaveBeenCalledWith('mail.triage', {
      ai: { provider: 'claude', model: 'claude-haiku-5-5' },
    });
    expect(app.root.querySelector('.mail-triage-note')?.textContent).toBe(
      'Triaged 2 messages. 1 could not be read; try again later.',
    );
    app.emit({ type: 'event', event: 'mail.changed', data: { status: READY } });
    await flush();
    expect(rows(app.root)[0]?.textContent).toContain('Needs reply');
    expect(rows(app.root)[0]?.getAttribute('aria-label')).toBe(
      'Unread, Ann Lee, Lunch?, Ann asks about Friday., Needs reply, ' +
        (rows(app.root)[0]?.querySelector('.mail-item-time')?.textContent ??
          ''),
    );
  });

  it('asks for an SMTP server on an account connected without one', async () => {
    const app = setUp({ ...READY, account: { ...account, smtp: null } });
    void app.view.show();
    await flush();
    expect(app.root.querySelector('.mail-problem')?.textContent).toContain(
      'Add the SMTP server',
    );
  });
});

describe('Mail keys', () => {
  beforeEach(() => document.body.replaceChildren());

  /** Presses `name` where the keyboard is, as the user would. */
  const key = (name: string, init: KeyboardEventInit = {}) =>
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent('keydown', {
        key: name,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  const focusedRow = () =>
    (document.activeElement as HTMLElement | null)?.dataset['mailId'];
  const subject = (root: HTMLElement) =>
    root.querySelector('.mail-subject')?.textContent;
  const inReader = (root: HTMLElement) =>
    root.querySelector('.mail-pane')?.contains(document.activeElement);

  async function inbox() {
    const app = setUp(READY, [
      summary(3, 'Third'),
      summary(2, 'Second'),
      summary(1, 'First'),
    ]);
    void app.view.show();
    await flush();
    return app;
  }

  it('moves with J and K, opens with Enter or O and goes back with Escape', async () => {
    const app = await inbox();
    // The view opens with the keyboard on its title: J goes to the list.
    key('j');
    expect(focusedRow()).toBe('3');
    key('j');
    key('j');
    key('j');
    expect(focusedRow()).toBe('1');
    key('k');
    expect(focusedRow()).toBe('2');
    key('Enter');
    await flush();
    expect(subject(app.root)).toBe('Second');
    expect(inReader(app.root)).toBe(true);
    // In the open conversation, J and K open the next and the previous one.
    key('j');
    await flush();
    expect(subject(app.root)).toBe('First');
    expect(inReader(app.root)).toBe(true);
    key('j');
    await flush();
    expect(subject(app.root)).toBe('First');
    key('k');
    key('k', { repeat: true });
    await flush();
    expect(subject(app.root)).toBe('Second');
    key('Escape');
    expect(focusedRow()).toBe('2');
    key('k');
    key('o');
    await flush();
    expect(subject(app.root)).toBe('Third');
    expect(inReader(app.root)).toBe(true);
  });

  it('keeps the keyboard where the user moved it while a conversation loads', async () => {
    const app = await inbox();
    key('j');
    key('Enter');
    // Before the conversation answers, the user goes back to the list.
    key('Escape');
    key('j');
    await flush();
    expect(subject(app.root)).toBe('Third');
    expect(focusedRow()).toBe('2');
  });

  it('writes a new mail with C and searches mail with /', async () => {
    const app = await inbox();
    key('/');
    expect(app.search).toHaveBeenCalledOnce();
    key('c');
    await flush();
    const compose = app.root.querySelector<HTMLElement>('.mail-compose');
    expect(compose?.hidden).toBe(false);
    expect(compose?.contains(document.activeElement)).toBe(true);
    // Typed in a field, the letters are text.
    key('j');
    key('/');
    expect(focusedRow()).toBeUndefined();
    expect(app.search).toHaveBeenCalledOnce();
  });
});

describe('New mail', () => {
  beforeEach(() => document.body.replaceChildren());

  const press = (root: HTMLElement, name: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => b.textContent === name)
      ?.click();
  const field = (root: HTMLElement, id: string) =>
    root.querySelector(`#${id}`) as HTMLInputElement;
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  const key = (input: HTMLElement, name: string) =>
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: name, bubbles: true }),
    );
  const suggestionsShown = () => new Promise((r) => setTimeout(r, 120));

  async function composing() {
    const app = setUp(READY, [
      summary(2, 'Lunch?'),
      {
        ...summary(1, 'Plans'),
        from: { name: 'Bo Park', address: 'bo@example.com' },
        people: [{ name: 'Bo Park', address: 'bo@example.com' }],
      },
    ]);
    void app.view.show();
    await flush();
    press(app.root, 'New mail');
    return app;
  }

  it('suggests a past sender after two letters and sends to the address in To', async () => {
    const app = await composing();
    const compose = app.root.querySelector<HTMLElement>('.mail-compose');
    expect(compose?.hidden).toBe(false);
    const to = field(app.root, 'mail-compose-to');
    expect(document.activeElement).toBe(to);

    type(to, 'a');
    await suggestionsShown();
    const list = app.root.querySelector<HTMLElement>(
      '#mail-compose-to-suggestions',
    );
    expect(list?.hidden).toBe(true);
    type(to, 'an');
    await suggestionsShown();
    expect(list?.hidden).toBe(false);
    expect(list?.textContent).toBe('Ann Leeann@example.com');
    key(to, 'ArrowDown');
    key(to, 'Enter');
    expect(to.value).toBe('Ann Lee <ann@example.com>, ');

    field(app.root, 'mail-compose-subject').value = 'Friday';
    press(app.root, 'Send');
    press(app.root, 'Send now?');
    expect(app.call).not.toHaveBeenCalledWith(
      'mail.sendNew',
      expect.anything(),
    );
    expect(app.root.textContent).toContain('Write something to send first.');

    field(app.root, 'mail-compose-text').value = 'Lunch on Friday?';
    // Cc shows when asked for, and suggests the others.
    const cc = field(app.root, 'mail-compose-cc');
    expect(cc.closest<HTMLElement>('.mail-compose-row')?.hidden).toBe(true);
    press(app.root, 'Cc');
    expect(document.activeElement).toBe(cc);
    // Ann is in To already.
    type(cc, 'an');
    await suggestionsShown();
    expect(
      app.root.querySelector<HTMLElement>('#mail-compose-cc-suggestions')
        ?.hidden,
    ).toBe(true);
    type(cc, 'bo');
    await suggestionsShown();
    key(cc, 'ArrowDown');
    key(cc, 'Enter');
    expect(cc.value).toBe('Bo Park <bo@example.com>, ');
    press(app.root, 'Send');
    press(app.root, 'Send now?');
    await flush();
    // Kept as a draft first, which goes once sent.
    expect(app.call).toHaveBeenCalledWith('mail.sendNew', {
      to: ['Ann Lee <ann@example.com>'],
      cc: ['Bo Park <bo@example.com>'],
      bcc: [],
      subject: 'Friday',
      text: 'Lunch on Friday?',
      draftId: DRAFT_ID,
    });
    await flush();
    expect(compose?.hidden).toBe(true);
    expect(app.root.textContent).toContain(
      'Mail sent to ann@example.com and 1 more.',
    );
    press(app.root, 'New mail');
    expect(to.value).toBe('');
    expect(cc.closest<HTMLElement>('.mail-compose-row')?.hidden).toBe(true);
  });

  it('refuses what is not an address, and keeps the text when sending fails', async () => {
    const app = await composing();
    app.failSending();
    const to = field(app.root, 'mail-compose-to');
    to.value = 'Ann Lee';
    field(app.root, 'mail-compose-text').value = 'Hello';
    press(app.root, 'Send');
    press(app.root, 'Send now?');
    expect(app.root.textContent).toContain(
      'This is not a mail address: Ann Lee.',
    );
    // Marked at fault, the status saying why as a problem, until typed in.
    const status = field(app.root, 'mail-compose-status');
    expect(to.getAttribute('aria-invalid')).toBe('true');
    expect(status.dataset.state).toBe('error');
    to.value = 'Ann Lee <ann@example.com>; bo@example.com';
    to.dispatchEvent(new Event('input'));
    expect(to.hasAttribute('aria-invalid')).toBe(false);
    expect(status.dataset.state).toBeUndefined();
    press(app.root, 'Send');
    press(app.root, 'Send now?');
    await flush();
    expect(app.call).toHaveBeenCalledWith('mail.sendNew', {
      to: ['Ann Lee <ann@example.com>', 'bo@example.com'],
      cc: [],
      bcc: [],
      subject: '',
      text: 'Hello',
      draftId: DRAFT_ID,
    });
    await flush();
    expect(app.root.textContent).toContain('The server said no.');
    expect(field(app.root, 'mail-compose-text').value).toBe('Hello');
  });

  it('keeps the new mail while a message is read', async () => {
    const app = await composing();
    field(app.root, 'mail-compose-text').value = 'Half written';
    rows(app.root)[0]?.click();
    expect(app.root.querySelector<HTMLElement>('.mail-compose')?.hidden).toBe(
      true,
    );
    app.view.compose();
    expect(app.root.querySelector<HTMLElement>('.mail-compose')?.hidden).toBe(
      false,
    );
    expect(field(app.root, 'mail-compose-text').value).toBe('Half written');
    // The message that was loading stays closed.
    app.gets.get(2)?.(message(2));
    await flush();
    expect(app.root.querySelector<HTMLElement>('.mail-compose')?.hidden).toBe(
      false,
    );
    expect(rows(app.root).some((row) => row.ariaCurrent === 'true')).toBe(
      false,
    );
  });

  it('keeps the fields as sent while sending, and leaves a message opened meanwhile alone', async () => {
    const app = await composing();
    const release = app.holdSending();
    const to = field(app.root, 'mail-compose-to');
    to.value = 'ann@example.com';
    field(app.root, 'mail-compose-text').value = 'Hello';
    press(app.root, 'Send');
    press(app.root, 'Send now?');
    expect(to.readOnly).toBe(true);
    expect(field(app.root, 'mail-compose-text').readOnly).toBe(true);
    press(app.root, 'Discard');
    press(app.root, 'Discard?');
    expect(to.value).toBe('ann@example.com');

    rows(app.root)[0]?.click();
    await flush();
    app.gets.get(2)?.(message(2));
    await flush();
    const reply = [...app.root.querySelectorAll('button')].find(
      (b) => b.textContent === 'Reply',
    );
    reply?.focus();
    release();
    await flush();
    expect(document.activeElement).toBe(reply);
    expect(app.root.querySelector<HTMLElement>('.mail-compose')?.hidden).toBe(
      true,
    );
    expect(app.root.textContent).toContain('Mail sent to ann@example.com.');
    expect(app.root.querySelector('.mail-subject')?.textContent).toBe('Lunch?');
    expect(to.readOnly).toBe(false);
    expect(to.value).toBe('');
  });

  it('opens the connect form without an account and stays out of the way after connecting', async () => {
    const app = setUp(NONE);
    void app.view.show();
    await flush();
    app.view.compose();
    const host = app.root.querySelector('#mail-host') as HTMLInputElement;
    host.focus();
    app.emit({
      type: 'event',
      event: 'mail.changed',
      data: { status: READY },
    });
    await flush();
    expect(document.activeElement).toBe(host);
  });

  describe('Mail view attachments', () => {
    beforeEach(() => document.body.replaceChildren());

    async function addToNewPage(app: ReturnType<typeof setUp>) {
      void app.view.show(1);
      await flush();
      app.gets.get(1)?.(
        message(1, { attachments: [{ name: 'bill.pdf', size: 900 }] }),
      );
      await flush();
      document.body.append(app.root);
      app.root
        .querySelector<HTMLButtonElement>('[aria-label="Add to page bill.pdf"]')
        ?.click();
      const find = app.root.querySelector<HTMLInputElement>(
        '.mail-attach-to input',
      )!;
      find.value = 'Invoices';
      find.dispatchEvent(new Event('input'));
      find.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
      await flush();
      await flush();
      return () =>
        app.root.querySelector('.mail-attachment-area [role=status]')
          ?.textContent;
    }

    it('makes the new page in the chosen project, then adds the file to it', async () => {
      const app = setUp(READY, [summary(1, 'Bill')]);
      const status = await addToNewPage(app);
      expect(app.call).toHaveBeenCalledWith('pages.create', {
        title: 'Invoices',
        projectId: 'project-1',
      });
      expect(app.call).toHaveBeenCalledWith('mail.attachToPage', {
        id: 1,
        index: 0,
        pageId: 'page-9',
      });
      expect(app.onPageCreated).toHaveBeenCalled();
      expect(status()).toBe('Added bill.pdf to “Invoices”. Open page');
      // The page made here is offered before the sidebar's list has it.
      app.root
        .querySelector<HTMLButtonElement>('[aria-label="Add to page bill.pdf"]')
        ?.click();
      const find = app.root.querySelector<HTMLInputElement>(
        '.mail-attach-to input',
      )!;
      find.value = 'Invo';
      find.dispatchEvent(new Event('input'));
      expect(
        [...app.root.querySelectorAll('[role=option]')].map(
          (o) => o.textContent,
        ),
      ).toEqual(['Invoices', 'New page “Invo”']);
    });

    it('says the page was made when the file could not be added to it', async () => {
      const app = setUp(READY, [summary(1, 'Bill')]);
      app.failAttaching();
      const status = await addToNewPage(app);
      expect(status()).toBe(
        'Made “Invoices”, but the file could not be added: File is empty',
      );
    });
  });
});

describe('Drafts', () => {
  beforeEach(() => document.body.replaceChildren());

  const AGENT_DRAFT: MailDraft = {
    id: DRAFT_ID,
    to: 'ann@example.com',
    cc: '',
    bcc: '',
    subject: 'Plans for Friday',
    text: 'Shall we meet at noon?',
    writtenBy: 'Claude Code',
    updatedAt: '2026-12-10T10:00:00.000Z',
  };
  const draftRows = (root: HTMLElement) => [
    ...root.querySelectorAll<HTMLButtonElement>('.mail-draft-item'),
  ];
  const press = (root: HTMLElement, name: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => b.textContent === name)
      ?.click();
  const field = (root: HTMLElement, id: string) =>
    root.querySelector(`#${id}`) as HTMLInputElement;

  it('lists drafts above the inbox with who wrote them, and sends one only on Send', async () => {
    const app = setUp(READY, [summary(1, 'Lunch?')], [AGENT_DRAFT]);
    void app.view.show();
    await flush();
    const [row] = draftRows(app.root);
    expect(row?.getAttribute('aria-label')).toMatch(
      /^Draft, Plans for Friday, To ann@example.com, Written by Claude Code/,
    );
    expect(row?.textContent).toContain('By Claude Code');

    row?.click();
    expect(field(app.root, 'mail-compose-to').value).toBe('ann@example.com');
    expect(field(app.root, 'mail-compose-text').value).toBe(
      'Shall we meet at noon?',
    );
    expect(app.root.textContent).toContain(
      'Written by Claude Code. Read it through before you send it.',
    );
    expect(app.call).not.toHaveBeenCalledWith(
      'mail.sendNew',
      expect.anything(),
    );
    await flush();
    expect(draftRows(app.root)[0]?.getAttribute('aria-current')).toBe('true');

    press(app.root, 'Send');
    press(app.root, 'Send now?');
    await flush();
    expect(app.call).toHaveBeenCalledWith('mail.sendNew', {
      to: ['ann@example.com'],
      cc: [],
      bcc: [],
      subject: 'Plans for Friday',
      text: 'Shall we meet at noon?',
      draftId: DRAFT_ID,
    });
    // Unchanged, so not kept again before it went.
    expect(app.call).not.toHaveBeenCalledWith(
      'mail.saveNewDraft',
      expect.anything(),
    );
  });

  it('keeps a new mail as a draft on leaving a field, and Discard throws it away', async () => {
    const app = setUp(READY, [summary(1, 'Lunch?')]);
    void app.view.show();
    await flush();
    press(app.root, 'New mail');
    const text = field(app.root, 'mail-compose-text');
    text.value = 'Half written';
    text.dispatchEvent(new Event('blur'));
    await flush();
    expect(app.call).toHaveBeenCalledWith('mail.saveNewDraft', {
      to: '',
      cc: '',
      bcc: '',
      subject: '',
      text: 'Half written',
    });
    text.value = 'Half written, and more';
    text.dispatchEvent(new Event('blur'));
    await flush();
    expect(app.call).toHaveBeenLastCalledWith('mail.saveNewDraft', {
      id: DRAFT_ID,
      to: '',
      cc: '',
      bcc: '',
      subject: '',
      text: 'Half written, and more',
    });

    press(app.root, 'Discard');
    press(app.root, 'Discard?');
    await flush();
    expect(app.call).toHaveBeenCalledWith('mail.deleteDraft', { id: DRAFT_ID });
  });

  it('opens a draft an assistant link names, or says it is gone', async () => {
    const app = setUp(READY, [summary(1, 'Lunch?')], [AGENT_DRAFT]);
    void app.view.show();
    app.view.openDraft(DRAFT_ID);
    await flush();
    expect(field(app.root, 'mail-compose-subject').value).toBe(
      'Plans for Friday',
    );
    app.view.openDraft('7b3f7d0e-0000-4000-8000-000000000000');
    await flush();
    expect(app.root.textContent).toContain('That draft was sent or discarded.');
  });
});
