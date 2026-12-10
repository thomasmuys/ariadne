import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { workspaceServer } from '../mcp.ts';
import { PageStore } from '../pages.ts';
import { TaskStore } from '../tasks/store.ts';
import { ArtifactStore } from './store.ts';

let database: OpenedDatabase;
let pages: PageStore;
let artifacts: ArtifactStore;
let client: Client;

beforeEach(async () => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  artifacts = new ArtifactStore(database.db);
  const server = workspaceServer({
    pages,
    tasks: new TaskStore(database.db),
    artifacts,
  });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0' });
  await server.connect(serverSide);
  await client.connect(clientSide);
});

afterEach(async () => {
  await client.close();
  database.close();
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content as { text: string }[];
  return { text: first!.text, isError: result.isError === true };
}

describe('artifact tools', () => {
  it('makes an artifact and embeds it in a page with the line it gives', async () => {
    const made = await call('create_artifact', {
      title: 'Damage calculator',
      html: '<input id=a><script>/* … */</script>',
    });
    const artifact = artifacts.list()[0]!;
    const line = `[Damage calculator](ariadne:artifact/${artifact.id})`;
    expect(made.text).toContain(line);
    const page = pages.create(null, 'Design doc');
    await call('append_to_page', { id: page.id, markdown: line });
    const doc = new Y.Doc();
    Y.applyUpdate(doc, pages.load(page.id));
    const [block] = doc.getXmlFragment('content').toArray() as Y.XmlElement[];
    expect(block?.nodeName).toBe('artifactEmbed');
    expect(block?.getAttributes()).toEqual({
      artifactId: artifact.id,
      title: 'Damage calculator',
    });
  });

  it('updates, lists and reads artifacts, and says when one is missing', async () => {
    const artifact = artifacts.create({ title: 'Calc', html: '<p>1</p>' });
    expect(
      await call('update_artifact', { id: artifact.id, html: '<p>2</p>' }),
    ).toEqual({ text: 'Updated artifact “Calc”.', isError: false });
    expect((await call('list_artifacts')).text).toBe(
      `- Calc (id: ${artifact.id})`,
    );
    const read = await call('read_artifact', { id: artifact.id });
    expect(read.text).toContain('<p>2</p>');
    expect(read.text).toContain('It cannot reach the network.');
    const missing = '00000000-0000-4000-8000-000000000001';
    expect(await call('read_artifact', { id: missing })).toEqual({
      text: `There is no artifact with id ${missing}.`,
      isError: true,
    });
    expect((await call('update_artifact', { id: artifact.id })).isError).toBe(
      true,
    );
  });
});
