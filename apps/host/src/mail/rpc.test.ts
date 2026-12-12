import type {
  MailMessage,
  MailReply,
  MailStatus,
  MailSummary,
  MailTriageResult,
  UsageSummary,
} from '@ariadne/contracts';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { startHost, type RunningHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { createHostToken } from '../token.ts';
import { answeringModel } from '../test-fixtures/model.ts';
import { startImapStandIn, type ImapStandIn } from './imap-stand-in.ts';
import { startSmtpStandIn, type SmtpStandIn } from './smtp-stand-in.ts';

let host: RunningHost;
let server: ImapStandIn;
let smtp: SmtpStandIn;
const token = createHostToken();

beforeEach(async () => {
  server = await startImapStandIn({
    user: 'me@example.com',
    password: 'secret',
    messages: [
      {
        raw: 'From: Ann <ann@example.com>\nSubject: Lunch?\nDate: Thu, 10 Dec 2026 09:00:00 +0000\n\nAt noon?\n',
      },
    ],
  });
  smtp = await startSmtpStandIn({ user: 'me@example.com', password: 'secret' });
  host = await startHost({
    databasePath: ':memory:',
    token,
    port: 0,
    // Triage gets the label prompt; anything else is a draft.
    aiModel: answeringModel((request) =>
      request.includes('NEEDS_REPLY')
        ? 'NEEDS_REPLY\nAnn asks about lunch at noon.'
        : 'Noon is good for me.',
    ),
  });
});

afterEach(async () => {
  await host.close();
  await server.close();
  await smtp.close();
});

it('connects an account, lists its inbox and tells every client', async () => {
  const client = await connectClient(host.url, token);
  const other = await connectClient(host.url, token);
  const status = result<MailStatus>(
    await client.call('mail.connect', {
      account: {
        host: '127.0.0.1',
        port: server.port,
        user: 'me@example.com',
        smtp: { host: '127.0.0.1', port: smtp.port },
      },
      secret: 'secret',
    }),
  );
  expect(status.state).toBe('ready');
  const list = result<MailSummary[]>(await client.call('mail.list'));
  expect(list.map((message) => message.subject)).toEqual(['Lunch?']);
  expect(
    other.events.some(
      (event) =>
        event.event === 'mail.changed' && event.data.status.state === 'ready',
    ),
  ).toBe(true);
  const id = list[0]?.id;
  await client.call('mail.conversation', { id });
  expect(result<MailSummary[]>(await other.call('mail.list'))[0]?.seen).toBe(
    true,
  );
  await other.call('mail.markUnread', { id });
  expect(result<MailSummary[]>(await client.call('mail.list'))[0]?.seen).toBe(
    false,
  );
  const task = result<{ key: string }>(
    await client.call('mail.makeTask', { id: list[0]?.id }),
  );
  expect(task.key).toMatch(/^T-\d+$/);
  expect(result<MailStatus>(await client.call('mail.disconnect')).state).toBe(
    'none',
  );
});

it('triages the inbox, drafts a reply and sends it only when asked', async () => {
  const client = await connectClient(host.url, token);
  await client.call('mail.connect', {
    account: {
      host: '127.0.0.1',
      port: server.port,
      user: 'me@example.com',
      smtp: { host: '127.0.0.1', port: smtp.port },
    },
    secret: 'secret',
  });
  const ai = { provider: 'local', model: 'qwen3:8b' };
  expect(
    result<MailTriageResult>(await client.call('mail.triage', { ai })),
  ).toEqual({ triaged: 1, skipped: 0 });
  const turns = async () =>
    result<UsageSummary>(await client.call('usage.summary', { range: '24h' }))
      .turns;
  // Each answer's tokens count in Usage.
  expect(await turns()).toBe(1);
  const [lunch] = result<MailSummary[]>(await client.call('mail.list'));
  expect(lunch).toMatchObject({
    triage: 'needs_reply',
    summary: 'Ann asks about lunch at noon.',
    seen: false,
  });
  const draft = result<{ draft: string }>(
    await client.call('mail.writeDraft', { id: lunch?.id, ai }),
  );
  expect(draft).toEqual({ draft: 'Noon is good for me.' });
  expect(await turns()).toBe(2);
  expect(
    result<MailMessage>(await client.call('mail.get', { id: lunch?.id })).reply,
  ).toMatchObject({
    kind: 'reply',
    to: 'Ann <ann@example.com>',
    subject: 'Re: Lunch?',
    draft: 'Noon is good for me.',
  });
  expect(smtp.received).toEqual([]);
  const sent = result<MailReply>(
    await client.call('mail.send', {
      id: lunch?.id,
      kind: 'reply',
      to: ['ann@example.com'],
      cc: [],
      bcc: [],
      text: 'Noon it is.',
    }),
  );
  expect(sent.repliedAt).not.toBeNull();
  expect(smtp.received.map((mail) => mail.to)).toEqual([['ann@example.com']]);
});
