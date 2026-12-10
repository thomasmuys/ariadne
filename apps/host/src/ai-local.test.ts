import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AiService } from './ai.ts';
import { LocalModels } from './ai-local.ts';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import {
  startLocalModelStandIn,
  type LocalModelStandIn,
} from './local-model-stand-in.ts';
import { PageStore } from './pages.ts';

let database: OpenedDatabase;
let server: LocalModelStandIn | undefined;
/** Plain servers that are not model servers. */
const others: Server[] = [];

beforeEach(() => {
  database = openDatabase(':memory:');
});
afterEach(async () => {
  database.close();
  await server?.close();
  server = undefined;
  for (const other of others.splice(0))
    await new Promise((resolve) => other.close(resolve));
});

const CHAT = '11111111-1111-4111-8111-111111111111';

/** An address nothing listens on: a port that was just freed. */
async function freeAddress(): Promise<string> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return `http://127.0.0.1:${port}/v1`;
}

/** A server that answers `/v1/models` with `body`. */
async function answering(status: number, body: string): Promise<string> {
  const probe = createServer((_req, res) => res.writeHead(status).end(body));
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as AddressInfo;
  others.push(probe);
  return `http://127.0.0.1:${port}/v1`;
}

function ask(ai: AiService, model: string, pageId?: string) {
  const events: { event: string; data: Record<string, unknown> }[] = [];
  let finished: () => void = () => {};
  const done = new Promise<void>((resolve) => (finished = resolve));
  ai.chat(
    {
      chatId: CHAT,
      provider: 'local',
      model,
      messages: [{ role: 'user', content: 'Hi there' }],
      ...(pageId ? { pageId } : {}),
    },
    'owner',
    (event) => {
      events.push(event);
      if (event.event === 'ai.finished') finished();
    },
  );
  return done.then(() => events.map((e) => [e.event, e.data]));
}

describe('LocalModels', () => {
  it("starts at Ollama's address and keeps the one set", () => {
    const local = new LocalModels({ db: database.db });
    expect(local.url()).toBe('http://localhost:11434/v1');
    local.setUrl('http://127.0.0.1:1234/v1');
    expect(new LocalModels({ db: database.db }).url()).toBe(
      'http://127.0.0.1:1234/v1',
    );
  });

  it("lists the server's models, leaving out names it cannot send", async () => {
    server = await startLocalModelStandIn({
      models: ['llama3.2:3b', 'qwen3:8b', 'bad name', 'qwen3:8b'],
    });
    const local = new LocalModels({ db: database.db });
    local.setUrl(server.url);
    expect(await local.server()).toEqual({
      url: server.url,
      models: ['llama3.2:3b', 'qwen3:8b'],
      error: null,
    });
  });

  it('says plainly when no server is running', async () => {
    const local = new LocalModels({ db: database.db });
    const url = await freeAddress();
    local.setUrl(url);
    expect(await local.server()).toEqual({
      url,
      models: [],
      error: `No model server answers at ${url}. Start Ollama or LM Studio, or check the address in AI settings.`,
    });
  });

  it('tells a server that is not a model server apart', async () => {
    const local = new LocalModels({ db: database.db });
    local.setUrl(await answering(404, '404 page not found'));
    expect((await local.server()).error).toMatch(
      /answered, but not like a model server \(HTTP 404\)\. Check the address; it usually ends in \/v1\.$/,
    );
    local.setUrl(await answering(200, '<html>Router login</html>'));
    expect((await local.server()).error).toMatch(/not like a model server/);
  });

  it('refuses a model list too large to be real', async () => {
    const local = new LocalModels({ db: database.db });
    local.setUrl(await answering(200, 'x'.repeat(2 * 1024 * 1024)));
    const answer = await local.server();
    expect(answer.models).toEqual([]);
    expect(answer.error).toMatch(/too large/);
  });
});

describe('Ask AI with a local model', () => {
  it('answers through the local server without a key', async () => {
    server = await startLocalModelStandIn({ models: ['llama3.2:3b'] });
    const ai = new AiService({ db: database.db });
    ai.local.setUrl(server.url);
    expect(await ask(ai, 'llama3.2:3b')).toEqual([
      ['ai.delta', { chatId: CHAT, text: 'llama3.2:3b s' }],
      ['ai.delta', { chatId: CHAT, text: 'ays: Hi there' }],
      ['ai.finished', { chatId: CHAT }],
    ]);
    expect(server.requests[0]).toMatchObject({
      model: 'llama3.2:3b',
      stream: true,
    });
  });

  it('answers from the page text when the model cannot use tools', async () => {
    server = await startLocalModelStandIn({
      models: ['gemma3'],
      noTools: ['gemma3'],
    });
    const pages = new PageStore(database.db);
    const page = pages.create(null, 'Plan');
    const ai = new AiService({ db: database.db, pages });
    ai.local.setUrl(server.url);
    const events = await ask(ai, 'gemma3', page.id);
    expect(events[0]).toEqual([
      'ai.note',
      {
        chatId: CHAT,
        text: 'This model cannot use tools, so it answers from the page text and cannot change the page.',
      },
    ]);
    expect(events.at(-1)).toEqual(['ai.finished', { chatId: CHAT }]);
    expect(server.requests.map((body) => 'tools' in body)).toEqual([
      true,
      false,
    ]);
  });

  it('says when the server is not running or lacks the model', async () => {
    const ai = new AiService({ db: database.db });
    const url = await freeAddress();
    ai.local.setUrl(url);
    expect((await ask(ai, 'llama3.2')).at(-1)).toEqual([
      'ai.finished',
      {
        chatId: CHAT,
        error: `No model server answers at ${url}. Start Ollama or LM Studio, or check the address in AI settings.`,
      },
    ]);
    server = await startLocalModelStandIn({ models: ['qwen3:8b'] });
    ai.local.setUrl(server.url);
    expect((await ask(ai, 'llama3.2')).at(-1)).toEqual([
      'ai.finished',
      {
        chatId: CHAT,
        error: `The server at ${server.url} has no model named llama3.2. Pick one it lists, or add it there first (for Ollama: ollama pull llama3.2).`,
      },
    ]);
    const wrong = await answering(404, '404 page not found');
    ai.local.setUrl(wrong);
    expect((await ask(ai, 'llama3.2')).at(-1)).toEqual([
      'ai.finished',
      {
        chatId: CHAT,
        error: `${wrong} has no chat endpoint. Check the address; it usually ends in /v1.`,
      },
    ]);
  });
});
