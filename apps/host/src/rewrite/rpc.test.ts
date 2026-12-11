import type { HostEvent, UsageSummary } from '@ariadne/contracts';
import { afterEach, beforeEach, expect, it } from 'vitest';
import * as Y from 'yjs';
import { fromMarkdown } from '../markdown/parse.ts';
import { toMarkdown } from '../markdown/write.ts';
import { startHost, type RunningHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { answeringModel } from '../test-fixtures/model.ts';
import { createHostToken } from '../token.ts';

let host: RunningHost;
const token = createHostToken();
let asked: string[];

beforeEach(async () => {
  asked = [];
  host = await startHost({
    databasePath: ':memory:',
    token,
    port: 0,
    versionPauseMs: 20,
    aiModel: answeringModel((request) => {
      asked.push(request);
      return '```markdown\nThe cat **sat** on [Plan](ariadne:page/00000000-0000-4000-8000-000000000000).\n```';
    }),
  });
});

afterEach(() => host.close());

/** Markdown as page content, base64, as an editor sends a selection. */
function content(markdown: string): string {
  const doc = new Y.Doc();
  doc.getXmlFragment('content').insert(0, fromMarkdown(markdown));
  return Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
}

/** Page content from an event back as Markdown. */
function markdownOf(base64: string): string {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(base64, 'base64'));
  return toMarkdown(doc);
}

const done = (events: HostEvent[], id: string) =>
  events.find(
    (event) => event.event === 'rewrite.done' && event.data.id === id,
  ) as Extract<HostEvent, { event: 'rewrite.done' }> | undefined;

it('rewrites the selection as page content, for the asking client only', async () => {
  const client = await connectClient(host.url, token);
  const other = await connectClient(host.url, token);
  const id = crypto.randomUUID();
  expect(
    result(
      await client.call('rewrite.start', {
        id,
        ask: { action: 'fix' },
        selection: content('Teh cat *sat*.'),
        before: 'A story.',
        ai: { provider: 'local', model: 'qwen3:8b' },
      }),
    ),
  ).toEqual({ id });
  await expect.poll(() => done(client.events, id)).toBeDefined();
  const event = done(client.events, id)!;
  expect(event.data.error).toBeNull();
  // The fence is gone, and the page link reads back as a link.
  expect(markdownOf(event.data.content!)).toBe(
    'The cat **sat** on [Plan](ariadne:page/00000000-0000-4000-8000-000000000000).',
  );
  expect(asked[0]).toContain('Teh cat *sat*.');
  expect(asked[0]).toContain('A story.');
  expect(other.events.some((e) => e.event.startsWith('rewrite.'))).toBe(false);
  // Its tokens count in Usage, on no run or chat.
  const spent = result<UsageSummary>(
    await client.call('usage.summary', { range: '24h' }),
  );
  expect(spent).toMatchObject({ turns: 1, tools: [{ tool: 'local' }] });
  expect(spent.tokens).toMatchObject({ input: 1, output: 1 });
  client.socket.close();
  other.socket.close();
});

it('refuses an empty selection and stops nothing twice', async () => {
  const client = await connectClient(host.url, token);
  const response = await client.call('rewrite.start', {
    id: crypto.randomUUID(),
    ask: { action: 'improve' },
    selection: content(''),
    ai: { provider: 'local', model: 'qwen3:8b' },
  });
  expect(response).toMatchObject({
    error: { message: 'Select text to rewrite.' },
  });
  expect(
    result(await client.call('rewrite.stop', { id: crypto.randomUUID() })),
  ).toEqual({ stopped: false });
  client.socket.close();
});
