// @vitest-environment happy-dom
import type {
  MailConversation,
  MailConversationMessage,
  MailMessage,
  MailReplyKind,
} from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { frameHeight } from './message-card.ts';
import { mailItem, mailMessage } from './mail-test-setup.ts';
import {
  createReader,
  hiddenAtFirst,
  openAtFirst,
  type ReaderActions,
} from './reader.ts';

const ME = 'me@example.com';

const item = mailItem;

function conversation(
  messages: MailConversationMessage[],
  replyTo = messages.at(-1)?.id ?? 0,
): MailConversation {
  return {
    id: messages[0]?.id ?? 0,
    folder: 'inbox',
    subject: 'Plan',
    messages,
    replyTo,
  };
}

function setUp() {
  const loads = new Map<
    number,
    { resolve(message: MailMessage): void; reject(error: Error): void }
  >();
  const actions = {
    load: vi.fn(
      (id: number) =>
        new Promise<MailMessage>((resolve, reject) =>
          loads.set(id, { resolve, reject }),
        ),
    ),
    act: vi.fn(),
    folders: () => [],
    reopen: vi.fn(),
    me: () => ME,
    makeTask: vi.fn(),
    openTask: vi.fn(),
    onError: vi.fn(),
    writeDraft: vi.fn(),
    reply: vi.fn((id: number, kind: MailReplyKind) =>
      Promise.resolve({
        ...mailMessage(id).reply,
        kind,
        to: kind === 'forward' ? '' : 'Ann Lee <ann@example.com>',
      }),
    ),
    saveDraft: vi.fn(() => Promise.resolve(null)),
    send: vi.fn(() => Promise.resolve(mailMessage(1).reply)),
    addresses: () => [],
  } as unknown as ReaderActions;
  const reader = createReader(actions);
  document.body.append(reader.element);
  const cards = () => [
    ...reader.element.querySelectorAll<HTMLElement>('.mail-card'),
  ];
  const opened = () =>
    cards()
      .filter((card) => card.dataset['open'] === 'true')
      .map((card) => Number(card.dataset['messageId']));
  const flush = () => new Promise((resolve) => setTimeout(resolve));
  return { reader, actions, loads, cards, opened, flush };
}

const buttonNamed = (root: HTMLElement, name: string) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent === name);

afterEach(() => document.body.replaceChildren());

describe('which messages open', () => {
  it('opens the newest, the one Reply answers and the unread ones', () => {
    const messages = [
      item(1),
      item(2, { seen: false }),
      item(3),
      item(4, { folder: 'sent' }),
    ];
    expect(openAtFirst(conversation(messages, 3))).toEqual(new Set([3, 4, 2]));
  });

  it('hides a long run of folded messages behind one line', () => {
    const messages = [1, 2, 3, 4, 5, 6].map((id) => item(id));
    expect(hiddenAtFirst(messages, new Set([6]))).toEqual(
      new Set([2, 3, 4, 5]),
    );
    expect(hiddenAtFirst(messages.slice(2), new Set([6]))).toEqual(new Set());
  });
});

describe('the conversation reader', () => {
  it('folds older messages and opens the newest, fetching only that one', () => {
    const t = setUp();
    t.reader.show({
      kind: 'conversation',
      conversation: conversation([
        item(1),
        item(2, {
          folder: 'sent',
          from: { name: 'Me', address: ME },
          recipients: 'Ann Lee <ann@example.com>, bob@example.com',
        }),
        item(3),
      ]),
    });
    expect(t.cards()).toHaveLength(3);
    expect(t.opened()).toEqual([3]);
    expect(t.actions.load).toHaveBeenCalledTimes(1);
    expect(t.reader.element.textContent).toContain('3 messages');
    expect(t.cards()[0]?.textContent).toContain('To me@example.com');
    expect(t.cards()[1]?.textContent).toContain('To Ann Lee, bob@example.com');
    // The user's own message names them as me.
    expect(t.cards()[1]?.querySelector('.mail-card-from')?.textContent).toBe(
      'me',
    );
  });

  it('opens a folded message on a press, and folds it again', async () => {
    const t = setUp();
    t.reader.show({
      kind: 'conversation',
      conversation: conversation([item(1), item(2)]),
    });
    const head = t.cards()[0]?.querySelector('button') as HTMLButtonElement;
    expect(head.getAttribute('aria-expanded')).toBe('false');
    head.click();
    expect(head.getAttribute('aria-expanded')).toBe('true');
    t.loads.get(1)?.resolve(mailMessage(1, { text: 'First text' }));
    await t.flush();
    expect(t.cards()[0]?.textContent).toContain('First text');
    head.click();
    head.click();
    // Opened again without a second fetch.
    expect(t.actions.load).toHaveBeenCalledTimes(2);
  });

  it('offers Reply, Reply all and Forward on each fetched message', async () => {
    const t = setUp();
    t.reader.show({
      kind: 'conversation',
      conversation: conversation([item(1), item(2, { folder: 'sent' })], 1),
    });
    expect(buttonNamed(t.reader.element, 'Reply')).toBeUndefined();
    expect(buttonNamed(t.reader.element, 'Draft reply')).toBeDefined();
    t.loads.get(1)?.resolve(mailMessage(1));
    t.loads.get(2)?.resolve(mailMessage(2, { folder: 'sent' }));
    await t.flush();
    for (const card of t.cards())
      expect(
        [...card.querySelectorAll('.mail-tools button')]
          .slice(0, 3)
          .map((b) => b.textContent),
      ).toEqual(['Reply', 'Reply all', 'Forward']);
  });

  it('answers one message at a time, keeping the other draft', async () => {
    const t = setUp();
    t.reader.show({
      kind: 'conversation',
      conversation: conversation([item(1, { seen: false }), item(2)], 2),
    });
    t.loads.get(1)?.resolve(mailMessage(1));
    t.loads.get(2)?.resolve(mailMessage(2));
    await t.flush();
    const [first, second] = t.cards();
    if (!first || !second) throw new Error('no cards');
    buttonNamed(first, 'Reply all')?.click();
    await t.flush();
    const form = () =>
      t.reader.element.querySelector<HTMLElement>('.mail-reply');
    expect(form()?.textContent).toContain('Reply all to Ann Lee’s message');
    const text =
      t.reader.element.querySelector<HTMLTextAreaElement>('#mail-reply-text');
    if (!text) throw new Error('no text');
    text.value = 'For the first';
    buttonNamed(second, 'Forward')?.click();
    // The first draft was saved before the forward took the form's place.
    expect(t.actions.saveDraft).toHaveBeenCalledWith(
      1,
      'For the first',
      expect.objectContaining({ kind: 'replyAll' }),
    );
    expect(t.reader.element.querySelectorAll('.mail-reply')).toHaveLength(1);
    await t.flush();
    expect(form()?.textContent).toContain('Forward Ann Lee’s message');
    expect(document.activeElement?.id).toBe('mail-reply-to');
  });

  it('brings a form back as it was left, and fresh after sending', async () => {
    const t = setUp();
    t.reader.show({
      kind: 'conversation',
      conversation: conversation([item(1, { seen: false }), item(2)], 2),
    });
    t.loads.get(1)?.resolve(mailMessage(1));
    t.loads.get(2)?.resolve(mailMessage(2));
    await t.flush();
    const [first, second] = t.cards();
    if (!first || !second) throw new Error('no cards');
    const text = () =>
      t.reader.element.querySelector<HTMLTextAreaElement>('#mail-reply-text');
    buttonNamed(first, 'Reply')?.click();
    await t.flush();
    const typed = text();
    if (typed) typed.value = 'Half a reply';
    buttonNamed(second, 'Reply')?.click();
    await t.flush();
    buttonNamed(first, 'Reply')?.click();
    await t.flush();
    expect(text()?.value).toBe('Half a reply');
    buttonNamed(t.reader.element, 'Send')?.click();
    buttonNamed(t.reader.element, 'Send now?')?.click();
    await t.flush();
    buttonNamed(first, 'Reply')?.click();
    await t.flush();
    expect(text()?.value).toBe('');
  });

  it('starts a reply by key on a message not fetched yet, once it lands', async () => {
    const t = setUp();
    t.reader.show({
      kind: 'conversation',
      conversation: conversation([item(1), item(2), item(3)], 3),
    });
    t.reader.answer('reply', 1);
    expect(t.opened()).toContain(1);
    expect(t.reader.element.querySelector('.mail-reply')).toBeNull();
    t.loads.get(1)?.resolve(mailMessage(1));
    await t.flush();
    expect(document.activeElement?.id).toBe('mail-reply-text');
    expect(
      t.reader.element.querySelector('.mail-reply')?.textContent,
    ).toContain('Reply to Ann Lee');
  });

  it('brings back a saved draft without taking the keyboard', async () => {
    const t = setUp();
    const drafted = item(1, { drafted: true });
    t.reader.show({
      kind: 'conversation',
      conversation: conversation([drafted, item(2)], 2),
    });
    // A message with a draft opens at first, to show it.
    expect(t.opened()).toEqual([1, 2]);
    const saved = mailMessage(1);
    t.loads.get(1)?.resolve({
      ...saved,
      reply: {
        ...saved.reply,
        kind: 'forward',
        to: 'zed@example.com',
        draft: 'FYI',
      },
    });
    await t.flush();
    const form = t.reader.element.querySelector<HTMLElement>('.mail-reply');
    expect(form?.hidden).toBe(false);
    expect(form?.textContent).toContain('Forward');
    expect(document.activeElement).toBe(document.body);
  });

  it('closes the form once sent and gives the keyboard back', async () => {
    const t = setUp();
    t.reader.show({
      kind: 'conversation',
      conversation: conversation([item(1)]),
    });
    t.loads.get(1)?.resolve(mailMessage(1));
    await t.flush();
    const reply = buttonNamed(t.reader.element, 'Reply');
    reply?.focus();
    reply?.click();
    const text =
      t.reader.element.querySelector<HTMLTextAreaElement>('#mail-reply-text');
    if (text) text.value = 'Thanks!';
    buttonNamed(t.reader.element, 'Send')?.click();
    buttonNamed(t.reader.element, 'Send now?')?.click();
    await t.flush();
    expect(t.reader.element.querySelector('.mail-reply')).toBeNull();
    expect(
      t.reader.element.querySelector('.mail-reply-status')?.textContent,
    ).toBe('Reply sent to ann@example.com.');
    expect(document.activeElement).toBe(reply);
  });

  it('says why a message could not be fetched, and tries again', async () => {
    const t = setUp();
    t.reader.show({
      kind: 'conversation',
      conversation: conversation([item(1)]),
    });
    t.loads
      .get(1)
      ?.reject(new Error('That message is no longer in the inbox.'));
    await t.flush();
    expect(t.cards()[0]?.querySelector('[role="alert"]')?.textContent).toBe(
      'That message is no longer in the inbox.',
    );
    buttonNamed(t.reader.element, 'Try again')?.click();
    expect(t.actions.load).toHaveBeenCalledTimes(2);
  });

  it('shows a long conversation’s middle behind one line until asked', () => {
    const t = setUp();
    t.reader.show({
      kind: 'conversation',
      conversation: conversation([1, 2, 3, 4, 5, 6].map((id) => item(id))),
    });
    const shown = () => t.cards().filter((card) => !card.hidden).length;
    expect(shown()).toBe(2);
    buttonNamed(t.reader.element, '4 older messages')?.click();
    expect(shown()).toBe(6);
    expect(document.activeElement).toBe(t.cards()[1]?.querySelector('button'));
  });

  it('acts on the whole conversation', () => {
    const t = setUp();
    t.reader.show({
      kind: 'conversation',
      conversation: conversation([item(5), item(6)]),
    });
    buttonNamed(t.reader.element, 'Archive')?.click();
    expect(t.actions.act).toHaveBeenCalledWith('archive', 5);
  });

  it('offers new messages without redrawing, and drops late answers', async () => {
    const t = setUp();
    t.reader.show({
      kind: 'conversation',
      conversation: conversation([item(5), item(6)]),
    });
    t.reader.grew(5, 2);
    expect(buttonNamed(t.reader.element, 'Show them')).toBeUndefined();
    t.reader.grew(5, 3);
    buttonNamed(t.reader.element, 'Show them')?.click();
    expect(t.actions.reopen).toHaveBeenCalledWith(5);
    t.reader.show({ kind: 'none' });
    t.loads.get(6)?.resolve(mailMessage(6, { text: 'late' }));
    await t.flush();
    expect(t.reader.element.textContent).toBe(
      'Choose a conversation to read it.',
    );
  });
});

describe('frameHeight', () => {
  it('fits a short reply and caps a long message', () => {
    expect(frameHeight({ text: 'Thanks!', html: null })).toBe(96);
    expect(frameHeight({ text: 'line\n'.repeat(10), html: null })).toBe(
      11 * 21 + 32,
    );
    expect(frameHeight({ text: 'x\n'.repeat(500), html: null })).toBe(640);
    expect(frameHeight({ text: 'Hi', html: '<p>Hi</p>' })).toBe(240);
    expect(frameHeight({ text: 'x\n'.repeat(500), html: '<p/>' })).toBe(720);
  });
});
