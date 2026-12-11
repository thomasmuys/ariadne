import type { HostEvent, PageVersion } from '@ariadne/contracts';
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

it("keeps a suggestion the user took as the assistant's change in History", async () => {
  const client = await connectClient(host.url, token);
  const { id } = result<{ id: string }>(
    await client.call('pages.create', { title: 'Plan' }),
  );
  const doc = new Y.Doc();
  const update = (by?: 'ai') =>
    client.call('pages.update', {
      id,
      update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64'),
      ...(by ? { by } : {}),
    });
  doc.getXmlFragment('content').insert(0, fromMarkdown('Teh cat.'));
  result(await update());
  const paragraph = doc.getXmlFragment('content').get(0) as Y.XmlElement;
  const words = paragraph.get(0) as Y.XmlText;
  words.delete(0, 3);
  words.insert(0, 'The');
  result(await update('ai'));
  await expect
    .poll(
      async () =>
        result<PageVersion[]>(await client.call('pages.history', { id }))
          .length,
    )
    .toBe(2);
  const versions = result<PageVersion[]>(
    await client.call('pages.history', { id }),
  );
  expect(versions.map((version) => version.author)).toEqual(['ai', 'user']);
  client.socket.close();
});
