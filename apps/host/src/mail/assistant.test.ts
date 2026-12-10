import type { AiChoice, MailSummary } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Completion } from '../ai/ai.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { RpcError } from '../rpc.ts';
import { MailAssistant } from './assistant.ts';
import type { Mail, OpenedMessage } from './mail.ts';
import { MailStore } from './store.ts';

const AI: AiChoice = { provider: 'claude', model: 'claude-haiku-5-5' };

let database: OpenedDatabase;
let store: MailStore;
let changes: number;
let opened: number[];

beforeEach(() => {
  database = openDatabase(':memory:');
  store = new MailStore(database.db);
  store.replaceAccount({
    host: 'imap.example.com',
    port: 993,
    user: 'me@example.com',
    smtp: null,
    signIn: 'password',
  });
  store.applySync({
    uidValidity: '1',
    remove: [],
    seen: new Map(),
    touched: new Set(),
    syncedAt: '2026-12-10T10:00:00.000Z',
    add: [
      message(1, 'Lunch?', false),
      message(2, 'Weekly digest', false),
      message(3, 'Read already', true),
    ],
  });
  changes = 0;
  opened = [];
});
afterEach(() => database.close());

function message(uid: number, subject: string, seen: boolean) {
  return {
    uid,
    from: { name: 'Ann', address: 'ann@example.com' },
    subject,
    date: `2026-12-10T0${uid}:00:00.000Z`,
    seen,
    messageId: `<m${uid}@example.com>`,
  };
}

const byId = (subject: string): MailSummary => {
  const found = store.list().find((m) => m.subject === subject);
  if (!found) throw new Error(`no ${subject}`);
  return found;
};

/** Mail that opens stored rows with a made-up body, and counts opens. */
function fakeMail(): Pick<Mail, 'open' | 'reply' | 'status'> {
  return {
    open: (id) => {
      opened.push(id);
      const row = store.find(id);
      if (!row) return Promise.reject(new Error('gone'));
      const result: OpenedMessage = {
        row,
        body: {
          to: 'me@example.com',
          text: `Body of ${row.subject}`,
          html: null,
          remoteImages: false,
          truncated: false,
          attachments: [],
        },
        thread: { replyTo: undefined, messageId: undefined, references: [] },
      };
      return Promise.resolve(result);
    },
    reply: (id) => ({
      to: { name: 'Ann', address: 'ann@example.com' },
      subject: 'Re: x',
      draft: store.find(id)?.draft ?? null,
      sentAt: null,
    }),
    status: () => ({
      account: {
        host: 'imap.example.com',
        port: 993,
        user: 'me@example.com',
        smtp: null,
        signIn: 'password',
      },
      state: 'ready',
      syncedAt: null,
    }),
  };
}

function assistant(
  answer: (completion: Completion) => string | Promise<string>,
  extra: Partial<ConstructorParameters<typeof MailAssistant>[0]> = {},
) {
  return new MailAssistant({
    db: database.db,
    mail: fakeMail(),
    ai: { complete: async (_choice, completion) => answer(completion) },
    changed: () => (changes += 1),
    ...extra,
  });
}

describe('triage', () => {
  it('labels unread messages only, and leaves them unread', async () => {
    const triage = assistant(({ prompt }) =>
      prompt.includes('digest')
        ? 'NEWSLETTER\nA weekly digest.'
        : 'NEEDS_REPLY\nAnn asks about lunch.',
    );
    expect(await triage.triage(AI)).toEqual({ triaged: 2, skipped: 0 });
    expect(byId('Lunch?')).toMatchObject({
      triage: 'needs_reply',
      summary: 'Ann asks about lunch.',
      seen: false,
    });
    expect(byId('Weekly digest').triage).toBe('newsletter');
    expect(byId('Read already').triage).toBeNull();
    expect(changes).toBe(2);
    // A second press finds nothing left to do.
    expect(await triage.triage(AI)).toEqual({ triaged: 0, skipped: 0 });
  });

  it('skips answers without a label and tries them again next time', async () => {
    const result = await assistant(() => 'Sure! Here is my analysis').triage(
      AI,
    );
    expect(result).toEqual({ triaged: 0, skipped: 2 });
    expect(store.untriaged(10)).toHaveLength(2);
  });

  it('stops at the first model failure and says why', async () => {
    const result = await assistant(() => {
      throw new RpcError('bad_request', 'Add your Anthropic key first.');
    }).triage(AI);
    expect(result).toEqual({
      triaged: 0,
      skipped: 0,
      error: 'Add your Anthropic key first.',
    });
    expect(opened).toHaveLength(1);
  });

  it('runs once for two presses at the same time', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const triage = assistant(async () => {
      await gate;
      return 'FYI\nNews.';
    });
    const first = triage.triage(AI);
    const second = triage.triage(AI);
    release();
    expect(await second).toEqual(await first);
    expect(opened).toHaveLength(2);
  });
});

describe('writeDraft', () => {
  it('writes a draft from the message, the workspace and the memory', async () => {
    const prompts: Completion[] = [];
    const lunch = byId('Lunch?');
    const reply = await assistant(
      (completion) => {
        prompts.push(completion);
        return 'Subject: Re: Lunch?\nFriday at noon works.';
      },
      {
        semantic: {
          search: () =>
            Promise.resolve([
              {
                kind: 'page',
                id: '11111111-1111-4111-8111-111111111111',
                title: 'Friday',
                snippet: 'Free after 12',
                score: 1,
              },
            ]),
        },
        memory: { prompt: () => 'Sign off with Cheers.' },
      },
    ).writeDraft(lunch.id, AI);
    expect(reply.draft).toBe('Friday at noon works.');
    expect(store.find(lunch.id)?.draft).toBe('Friday at noon works.');
    expect(prompts[0]?.prompt).toContain('Body of Lunch?');
    expect(prompts[0]?.prompt).toContain('Free after 12');
    expect(prompts[0]?.instructions).toContain('Sign off with Cheers.');
  });

  it('writes one draft at a time per message', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const writer = assistant(async () => {
      await gate;
      return 'Yes.';
    });
    const lunch = byId('Lunch?');
    const first = writer.writeDraft(lunch.id, AI);
    await expect(writer.writeDraft(lunch.id, AI)).rejects.toThrow(
      /already being written/,
    );
    release();
    expect((await first).draft).toBe('Yes.');
  });

  it('keeps the old draft when the model fails', async () => {
    const lunch = byId('Lunch?');
    store.setDraft(lunch.id, 'My own words');
    await expect(
      assistant(() => {
        throw new RpcError('bad_request', 'Anthropic failed: overloaded');
      }).writeDraft(lunch.id, AI),
    ).rejects.toThrow(/overloaded/);
    await expect(
      assistant(() => '   ').writeDraft(lunch.id, AI),
    ).rejects.toThrow(/no reply/);
    expect(store.find(lunch.id)?.draft).toBe('My own words');
  });
});
