// @vitest-environment happy-dom
import type { MailMessage, MailReply } from '@ariadne/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createReplyBox, type ReplyActions } from './reply-box.ts';

const reply = (overrides: Partial<MailReply> = {}): MailReply => ({
  to: { name: 'Ann Lee', address: 'ann@example.com' },
  subject: 'Re: Lunch?',
  draft: null,
  sentAt: null,
  ...overrides,
});

const message = (overrides: Partial<MailReply> = {}): MailMessage => ({
  id: 7,
  folder: 'inbox',
  from: { name: 'Ann Lee', address: 'ann@example.com' },
  subject: 'Lunch?',
  date: '2026-12-10T09:00:00.000Z',
  seen: true,
  triage: 'needs_reply',
  summary: null,
  replied: false,
  messageId: '<m7@example.com>',
  to: 'me@example.com',
  text: 'Friday?',
  html: null,
  remoteImages: false,
  truncated: false,
  attachments: [],
  reply: reply(overrides),
});

const flush = () => new Promise((resolve) => setTimeout(resolve));

function setUp(
  overrides: Partial<MailReply> = {},
  actions: Partial<ReplyActions> = {},
) {
  const calls = {
    writeDraft: vi.fn(() =>
      Promise.resolve(reply({ draft: 'Friday at noon works.' })),
    ),
    saveDraft: vi.fn((_id: number, draft: string | null) =>
      Promise.resolve(reply({ draft })),
    ),
    send: vi.fn(() =>
      Promise.resolve(reply({ sentAt: '2026-12-10T10:00:00.000Z' })),
    ),
    ...actions,
  };
  const box = createReplyBox(message(overrides), calls);
  document.body.replaceChildren(...box.starters, box.element);
  const find = (text: string) =>
    [...document.querySelectorAll('button')].find(
      (b) => b.textContent === text,
    );
  const field = () =>
    document.querySelector<HTMLTextAreaElement>('#mail-reply-text');
  const status = () =>
    document.querySelector('.mail-reply-status')?.textContent;
  return { box, calls, find, field, status };
}

describe('reply box', () => {
  beforeEach(() => document.body.replaceChildren());

  it('stays out of the way until the user starts a reply', () => {
    const app = setUp();
    expect(app.field()?.closest<HTMLElement>('.mail-reply')?.hidden).toBe(true);
    app.find('Reply')?.click();
    expect(app.field()?.closest<HTMLElement>('.mail-reply')?.hidden).toBe(
      false,
    );
    expect(document.activeElement).toBe(app.field());
    expect(document.querySelector('label')?.textContent).toBe(
      'Reply to Ann Lee <ann@example.com>',
    );
  });

  it('has the AI write a draft, which the user can then edit', async () => {
    let answer: (value: MailReply) => void = () => {};
    const app = setUp(
      {},
      {
        writeDraft: vi.fn(
          () => new Promise<MailReply>((resolve) => (answer = resolve)),
        ),
      },
    );
    const write = app.find('Draft reply');
    write?.click();
    expect(write?.getAttribute('aria-disabled')).toBe('true');
    expect(app.field()?.readOnly).toBe(true);
    expect(app.status()).toBe('Writing a draft…');
    answer(reply({ draft: 'Friday at noon works.' }));
    await flush();
    expect(app.field()?.value).toBe('Friday at noon works.');
    expect(app.field()?.readOnly).toBe(false);
    expect(write?.hasAttribute('aria-disabled')).toBe(false);
  });

  it('saves edits as a draft when the field loses focus or the box goes', () => {
    const app = setUp({ draft: 'Hi Ann' });
    const field = app.field();
    if (!field) throw new Error('no field');
    field.value = 'Hi Ann, Friday works.';
    field.dispatchEvent(new Event('blur'));
    expect(app.calls.saveDraft).toHaveBeenCalledWith(
      7,
      'Hi Ann, Friday works.',
    );
    field.value = 'Hi Ann, Friday works!';
    app.box.dispose();
    expect(app.calls.saveDraft).toHaveBeenLastCalledWith(
      7,
      'Hi Ann, Friday works!',
    );
    expect(app.calls.saveDraft).toHaveBeenCalledTimes(2);
  });

  it('sends only on a second press, with the text as edited', async () => {
    const app = setUp({ draft: 'See you Friday.' });
    const send = app.find('Send');
    send?.click();
    expect(app.calls.send).not.toHaveBeenCalled();
    expect(send?.textContent).toBe('Send now?');
    send?.click();
    expect(app.calls.send).toHaveBeenCalledWith(7, 'See you Friday.');
    await flush();
    expect(app.status()).toBe('Reply sent.');
    expect(app.field()?.closest<HTMLElement>('.mail-reply')?.hidden).toBe(true);
    expect(
      document.querySelector('.mail-reply-area .mail-meta')?.textContent,
    ).toMatch(/^You replied from Ariadne on /);
  });

  it('keeps the text and says why when sending fails', async () => {
    const app = setUp(
      { draft: 'See you Friday.' },
      {
        send: vi.fn(() =>
          Promise.reject(new Error('smtp.example.com refused the password.')),
        ),
      },
    );
    app.find('Send')?.click();
    app.find('Send now?')?.click();
    await flush();
    expect(app.status()).toBe('smtp.example.com refused the password.');
    expect(app.field()?.value).toBe('See you Friday.');
  });

  it('drops a draft that comes back after the message closed', async () => {
    let answer: (value: MailReply) => void = () => {};
    const app = setUp(
      {},
      {
        writeDraft: vi.fn(
          () => new Promise<MailReply>((resolve) => (answer = resolve)),
        ),
      },
    );
    app.find('Draft reply')?.click();
    app.box.dispose();
    answer(reply({ draft: 'Late' }));
    await flush();
    expect(app.field()?.value).toBe('');
    expect(app.status()).toBe('Writing a draft…');
  });

  it('asks before a new draft replaces what the user wrote', async () => {
    const app = setUp({ draft: 'My own words' });
    app.find('Draft reply')?.click();
    expect(app.calls.writeDraft).not.toHaveBeenCalled();
    expect(app.status()).toMatch(/Press again/);
    app.find('Replace draft?')?.click();
    expect(app.calls.writeDraft).toHaveBeenCalledWith(7);
    await flush();
    expect(app.field()?.value).toBe('Friday at noon works.');
  });

  it('says when replies go somewhere other than the sender', () => {
    setUp({ to: { name: 'Ann', address: 'ann@elsewhere.example' } });
    expect(document.body.textContent).toContain(
      'This message asks for replies to ann@elsewhere.example, not to ann@example.com.',
    );
  });
});
