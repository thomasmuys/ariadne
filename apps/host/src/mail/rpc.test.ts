import type { MailStatus, MailSummary } from '@ariadne/contracts';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { startHost, type RunningHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { createHostToken } from '../token.ts';
import { startImapStandIn, type ImapStandIn } from './imap-stand-in.ts';

let host: RunningHost;
let server: ImapStandIn;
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
  host = await startHost({ databasePath: ':memory:', token, port: 0 });
});

afterEach(async () => {
  await host.close();
  await server.close();
});

it('connects an account, lists its inbox and tells every client', async () => {
  const client = await connectClient(host.url, token);
  const other = await connectClient(host.url, token);
  const status = result<MailStatus>(
    await client.call('mail.connect', {
      account: { host: '127.0.0.1', port: server.port, user: 'me@example.com' },
      password: 'secret',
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
  const task = result<{ key: string }>(
    await client.call('mail.makeTask', { id: list[0]?.id }),
  );
  expect(task.key).toMatch(/^T-\d+$/);
  expect(result<MailStatus>(await client.call('mail.disconnect')).state).toBe(
    'none',
  );
});
