import type {
  HostEvent,
  MailConversationSummary,
  MailState,
  MailStatus,
} from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createMailLinks, type MailLinksOptions } from './mail-links.ts';
import { mailRow } from './mail-test-setup.ts';

const summary = (
  id: number,
  subject: string,
  messageId: string | null,
  date = `2026-12-1${id}T09:00:00.000Z`,
) => mailRow(id, { subject, messageId, date, seen: true });

const status = (state: MailState, syncedAt: string | null): MailStatus => ({
  account: null,
  state,
  syncedAt,
});

function setUp(state: MailState, list: MailConversationSummary[]) {
  const answers = {
    state,
    list,
    syncedAt: null as string | null,
  };
  const listeners: ((event: HostEvent) => void)[] = [];
  const pending: (() => void)[] = [];
  let hold = false;
  // Each answer is what the host held when it was asked.
  const answer = <T>(value: () => T) => {
    const now = value();
    return new Promise<T>((resolve) => {
      if (hold) pending.push(() => resolve(now));
      else resolve(now);
    });
  };
  const call = vi.fn((method: string) =>
    method === 'mail.status'
      ? answer(() => status(answers.state, answers.syncedAt))
      : answer(() => answers.list),
  );
  const api = {
    call,
    onHostEvent: (listener: (event: HostEvent) => void) => {
      listeners.push(listener);
      return () => undefined;
    },
  } as unknown as MailLinksOptions['api'];
  const open = vi.fn();
  const redraw = vi.fn();
  const links = createMailLinks({ api, open, redraw, onError: vi.fn() });
  return {
    links,
    open,
    redraw,
    answers,
    hold: (on: boolean) => (hold = on),
    release: (index: number) => pending[index]?.(),
    changed: () =>
      listeners.forEach((listener) =>
        listener({
          type: 'event',
          event: 'mail.changed',
          data: { status: status(answers.state, answers.syncedAt) },
        }),
      ),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve));

describe('mail links', () => {
  it('finds a message by its Message-ID and opens its conversation', async () => {
    const app = setUp('ready', [
      {
        ...summary(3, '', '<c@x>'),
        messageIds: ['<a@x>', '<mine@x>', '<c@x>'],
      },
      summary(1, 'No id', null),
    ]);
    const { chipOptions } = app.links;
    expect(chipOptions.mailReady()).toBe(false);
    await app.links.load();
    expect(chipOptions.mailReady()).toBe(true);
    // Any message of the conversation, and a subject even when it has none.
    expect(chipOptions.mailSubject('<a@x>')).toBe('(no subject)');
    expect(chipOptions.mailSubject('<mine@x>')).toBe('(no subject)');
    expect(chipOptions.mailSubject('<b@x>')).toBeUndefined();
    // One row per conversation in the menu, linking its newest message.
    expect(app.links.list().map((m) => [m.id, m.messageId])).toEqual([
      [3, '<c@x>'],
    ]);
    chipOptions.openMail('<a@x>');
    expect(app.open).toHaveBeenCalledWith(3);
    chipOptions.openMail('<b@x>');
    expect(app.open).toHaveBeenCalledTimes(1);
  });

  it('waits for the password and the first check before calling a message gone', async () => {
    const app = setUp('locked', [summary(1, 'Lunch', '<a@x>')]);
    await app.links.load();
    expect(app.links.chipOptions.mailReady()).toBe(false);
    // Clicking a chip meanwhile opens Mail, which says why.
    app.links.chipOptions.openMail('<b@x>');
    expect(app.open).toHaveBeenCalledWith();
    app.answers.state = 'syncing';
    app.changed();
    await flush();
    expect(app.links.chipOptions.mailReady()).toBe(false);
    app.answers.state = 'ready';
    app.answers.syncedAt = '2026-12-10T09:00:00.000Z';
    app.changed();
    await flush();
    expect(app.links.chipOptions.mailReady()).toBe(true);
    // Later checks keep the list they had: chips don't flicker.
    app.answers.state = 'syncing';
    app.changed();
    await flush();
    expect(app.links.chipOptions.mailReady()).toBe(true);
  });

  it('redraws chips only when what they show changed', async () => {
    const app = setUp('ready', [summary(1, 'Lunch', '<a@x>')]);
    await app.links.load();
    expect(app.redraw).toHaveBeenCalledTimes(1);
    app.changed();
    await flush();
    expect(app.redraw).toHaveBeenCalledTimes(1);
    app.answers.list = [summary(1, 'Lunch on Friday', '<a@x>')];
    app.changed();
    await flush();
    expect(app.redraw).toHaveBeenCalledTimes(2);
    expect(app.links.chipOptions.mailSubject('<a@x>')).toBe('Lunch on Friday');
  });

  it('keeps the newest answer when an older one lands last', async () => {
    const app = setUp('ready', [summary(1, 'Old', '<a@x>')]);
    app.hold(true);
    const first = app.links.load();
    app.answers.list = [summary(1, 'New', '<a@x>')];
    const second = app.links.load();
    // The second load's answers land first, then the first's.
    app.release(2);
    app.release(3);
    await second;
    app.release(0);
    app.release(1);
    await first;
    expect(app.links.chipOptions.mailSubject('<a@x>')).toBe('New');
  });
});
