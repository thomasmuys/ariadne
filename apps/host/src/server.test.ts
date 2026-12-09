import type {
  SDKMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import {
  MAX_FILE_BYTES,
  hostSubprotocols,
  HealthResponse,
  HostEvent,
  PROTOCOL_VERSION,
  RpcResponse,
} from '@ariadne/contracts';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import * as Y from 'yjs';
import type { RunQuery } from './agent-runs.ts';
import { startHost, type RunningHost } from './server.ts';
import { createHostToken } from './token.ts';

let dir: string;
let host: RunningHost | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-host-'));
});

afterEach(async () => {
  await host?.close();
  host = undefined;
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const TOKEN = createHostToken();

function connect(
  url: string,
  {
    origin,
    protocols = hostSubprotocols(TOKEN),
  }: { origin?: string; protocols?: string[] } = {},
): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, protocols, origin ? { origin } : {});
    socket.once('open', () => resolve(socket));
    socket.once('error', reject);
  });
}

function call(socket: WebSocket, message: unknown): Promise<RpcResponse> {
  return new Promise((resolve) => {
    socket.once('message', (data) =>
      resolve(RpcResponse.parse(JSON.parse(data.toString()))),
    );
    socket.send(
      typeof message === 'string' ? message : JSON.stringify(message),
    );
  });
}

describe('host', () => {
  it('answers health over WebSocket on a fresh database', async () => {
    host = await startHost({
      token: TOKEN,
      databasePath: join(dir, 'workspace.sqlite'),
      port: 0,
    });
    const socket = await connect(host.url);

    const response = await call(socket, { id: '1', method: 'health' });

    expect(response.id).toBe('1');
    expect('result' in response).toBe(true);
    const result = HealthResponse.parse(
      'result' in response ? response.result : null,
    );
    expect(result.protocolVersion).toBe(PROTOCOL_VERSION);
    socket.close();
  });

  it('runs migrations and closes the database on shutdown', async () => {
    const path = join(dir, 'workspace.sqlite');
    host = await startHost({ token: TOKEN, databasePath: path, port: 0 });
    await host.close();
    host = undefined;

    const sqlite = new Database(path);
    const tables = sqlite
      .prepare("select name from sqlite_master where type = 'table'")
      .all() as { name: string }[];
    sqlite.close();
    expect(tables.map((t) => t.name)).toContain('workspace_meta');

    // Starting again on the same file applies no migration twice.
    host = await startHost({ token: TOKEN, databasePath: path, port: 0 });
  });

  it('returns errors for bad messages and keeps the connection open', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const socket = await connect(host.url);

    expect(await call(socket, 'not json')).toMatchObject({
      id: null,
      error: { code: 'parse_error' },
    });
    expect(await call(socket, { id: '2', method: 'nope' })).toMatchObject({
      id: '2',
      error: { code: 'method_not_found' },
    });
    expect(
      await call(socket, { id: '3', method: 'health', params: { extra: 1 } }),
    ).toMatchObject({ id: '3', error: { code: 'invalid_params' } });
    expect(await call(socket, { id: '4', method: 'health' })).toHaveProperty(
      'result',
    );
    socket.close();
  });

  it('refuses connections from web page origins', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    await expect(
      connect(host.url, { origin: 'https://evil.example' }),
    ).rejects.toThrow();
  });

  it('allows origins it was told to trust', async () => {
    host = await startHost({
      token: TOKEN,
      databasePath: ':memory:',
      port: 0,
      allowedOrigins: ['app://ariadne'],
    });
    const socket = await connect(host.url, { origin: 'app://ariadne' });
    socket.close();
  });

  it('closes open connections on shutdown', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const socket = await connect(host.url);
    const closed = new Promise<number>((resolve) =>
      socket.once('close', (code) => resolve(code)),
    );
    await host.close();
    host = undefined;
    expect(await closed).toBe(1001);
  });

  it('survives a client that sends an oversized message', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const big = await connect(host.url);
    const closed = new Promise<number>((resolve) =>
      big.once('close', (code) => resolve(code)),
    );
    big.send('x'.repeat(9 * 1024 * 1024));
    // 1009 (message too big), or 1006 where Windows resets the connection.
    expect([1006, 1009]).toContain(await closed);

    const socket = await connect(host.url);
    expect(await call(socket, { id: '1', method: 'health' })).toHaveProperty(
      'result',
    );
    socket.close();
  });

  it('refuses to start when the port is taken, before opening the database', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const path = join(dir, 'second.sqlite');
    await expect(
      startHost({ token: TOKEN, databasePath: path, port: host.port }),
    ).rejects.toThrow();
    expect(existsSync(path)).toBe(false);
  });

  it('refuses connections without the token or with a wrong one', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    await expect(connect(host.url, { protocols: [] })).rejects.toThrow(/401/);
    await expect(
      connect(host.url, { protocols: hostSubprotocols(createHostToken()) }),
    ).rejects.toThrow(/401/);
    await expect(
      connect(host.url, { protocols: ['ariadne.v1'] }),
    ).rejects.toThrow(/401/);
  });

  it('answers with the RPC subprotocol and never echoes the token', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const socket = await connect(host.url);
    expect(socket.protocol).toBe('ariadne.v1');
    socket.close();
  });

  it('refuses to start without a valid token', async () => {
    await expect(
      startHost({ token: 'short', databasePath: ':memory:', port: 0 }),
    ).rejects.toThrow();
  });

  it('serves page methods and reports bad requests clearly', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const socket = await connect(host.url);
    const created = await call(socket, {
      id: '1',
      method: 'pages.create',
      params: { title: 'Notes' },
    });
    expect(created).toMatchObject({
      result: { title: 'Notes', parentId: null },
    });
    expect(await call(socket, { id: '2', method: 'pages.list' })).toMatchObject(
      { result: [{ title: 'Notes' }] },
    );
    expect(
      await call(socket, {
        id: '3',
        method: 'pages.rename',
        params: { id: '00000000-0000-4000-8000-000000000000', title: 'x' },
      }),
    ).toMatchObject({
      error: { code: 'bad_request', message: 'Page not found' },
    });
    socket.close();
  });

  it('loads a page whose stored state is larger than one update', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const socket = await connect(host.url);
    const created = await call(socket, { id: '1', method: 'pages.create' });
    const pageId = (created as { result: { id: string } }).result.id;
    const doc = new Y.Doc();
    // Three updates of ~2 MiB base64 each: every one fits, the total does not.
    for (let i = 0; i < 3; i++) {
      const before = Y.encodeStateVector(doc);
      doc.getText('t').insert(0, randomText(1_500_000));
      const update = Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString(
        'base64',
      );
      expect(
        await call(socket, {
          id: `u${i}`,
          method: 'pages.update',
          params: { id: pageId, update },
        }),
      ).toHaveProperty('result');
    }
    const loaded = await call(socket, {
      id: 'l',
      method: 'pages.load',
      params: { id: pageId },
    });
    expect(loaded).toHaveProperty('result.state');
    socket.close();
  });

  it('stores the largest allowed image in one call and serves it back', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const socket = await connect(host.url);
    const bytes = Buffer.alloc(MAX_FILE_BYTES, 7);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
    const uploaded = await call(socket, {
      id: 'u',
      method: 'files.upload',
      params: { type: 'image/png', data: bytes.toString('base64') },
    });
    const id = (uploaded as { result: { id: string } }).result.id;
    const got = await call(socket, {
      id: 'g',
      method: 'files.get',
      params: { id },
    });
    const data = (got as { result: { type: string; data: string } }).result;
    expect(data.type).toBe('image/png');
    expect(Buffer.from(data.data, 'base64').equals(bytes)).toBe(true);
    socket.close();
  });

  it('tells other clients about page changes they watch', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const writer = await connect(host.url);
    const reader = await connect(host.url);
    const created = await call(writer, { id: '1', method: 'pages.create' });
    const pageId = (created as { result: { id: string } }).result.id;
    expect(
      await call(reader, {
        id: 'w',
        method: 'pages.watch',
        params: { ids: [pageId] },
      }),
    ).toMatchObject({ result: { watching: 1 } });

    const seenByReader: unknown[] = [];
    let answered: () => void = () => {};
    reader.on('message', (data) => {
      const message = JSON.parse(data.toString()) as { type: string };
      if (message.type === 'event') seenByReader.push(HostEvent.parse(message));
      else answered();
    });
    const seenByWriter: unknown[] = [];
    writer.on('message', (data) => {
      const message = JSON.parse(data.toString()) as { type: string };
      if (message.type === 'event') seenByWriter.push(message);
    });

    const doc = new Y.Doc();
    doc.getText('t').insert(0, 'hello');
    const update = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
    await call(writer, {
      id: '2',
      method: 'pages.update',
      params: { id: pageId, update },
    });
    await call(writer, {
      id: '3',
      method: 'pages.rename',
      params: { id: pageId, title: 'Renamed' },
    });
    // A page the reader does not watch: only the tree event reaches it.
    const other = await call(writer, { id: '4', method: 'pages.create' });
    const otherId = (other as { result: { id: string } }).result.id;
    await call(writer, {
      id: '5',
      method: 'pages.update',
      params: { id: otherId, update },
    });
    // The reader's own call is answered after every earlier event.
    await new Promise<void>((resolve) => {
      answered = resolve;
      reader.send(JSON.stringify({ id: 'h', method: 'health' }));
    });

    expect(seenByReader).toEqual([
      { type: 'event', event: 'page.updated', data: { id: pageId, update } },
      { type: 'event', event: 'pages.changed', data: {} },
      { type: 'event', event: 'pages.changed', data: {} },
    ]);
    expect(seenByWriter).toEqual([]);
    writer.close();
    reader.close();
  });

  it('serves links and tells every client when backlinks change', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const writer = await connect(host.url);
    const reader = await connect(host.url);
    const seen = new Map<WebSocket, unknown[]>([
      [writer, []],
      [reader, []],
    ]);
    const waiting = new Map<string, (result: unknown) => void>();
    for (const [socket, events] of seen) {
      socket.on('message', (data) => {
        const message = JSON.parse(data.toString()) as {
          type: string;
          id?: string;
          result?: unknown;
        };
        if (message.type === 'event') events.push(message);
        else waiting.get(message.id!)?.(message.result);
      });
    }
    // Events and answers share the socket, so answers are matched by id.
    let next = 0;
    const request = (socket: WebSocket, method: string, params: unknown) =>
      new Promise<unknown>((resolve) => {
        const id = String(next++);
        waiting.set(id, resolve);
        socket.send(JSON.stringify({ id, method, params }));
      });
    const create = async (title: string) =>
      ((await request(writer, 'pages.create', { title })) as { id: string }).id;
    const source = await create('Levels');
    const target = await create('Combat');

    const doc = new Y.Doc();
    const paragraph = new Y.XmlElement('paragraph');
    const link = new Y.XmlElement('pageLink');
    link.setAttribute('pageId', target);
    paragraph.insert(0, [link]);
    doc.getXmlFragment('content').insert(0, [paragraph]);
    await request(writer, 'pages.update', {
      id: source,
      update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64'),
    });
    expect(await request(reader, 'pages.links', { id: target })).toEqual({
      links: [],
      backlinks: [{ id: source, title: 'Levels' }],
    });
    const expected = {
      type: 'event',
      event: 'backlinks.changed',
      data: { ids: [target] },
    };
    const backlinkEvents = (socket: WebSocket) =>
      seen
        .get(socket)!
        .filter(
          (event) => (event as { event: string }).event === 'backlinks.changed',
        );
    // The writer hears it too: its other windows may show those pages.
    expect(backlinkEvents(writer)).toEqual([expected]);
    expect(backlinkEvents(reader)).toEqual([expected]);
    expect(HostEvent.parse(expected)).toEqual(expected);
    writer.close();
    reader.close();
  });

  it('adds captured notes to the Inbox and tells the caller too', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const app = await connect(host.url);
    const events: unknown[] = [];
    const answers = new Map<string, (response: RpcResponse) => void>();
    app.on('message', (data) => {
      const message = JSON.parse(data.toString()) as { type: string };
      if (message.type === 'event') events.push(HostEvent.parse(message));
      else {
        const response = RpcResponse.parse(message);
        if (response.id !== null) answers.get(response.id)?.(response);
      }
    });
    // Events arrive before the answer here, so match answers by id.
    const ask = (
      _socket: WebSocket,
      message: { id: string; method: string; params?: unknown },
    ) =>
      new Promise<RpcResponse>((resolve) => {
        answers.set(message.id, resolve);
        app.send(JSON.stringify(message));
      });

    const first = await ask(app, {
      id: '1',
      method: 'inbox.add',
      params: { text: '  Buy milk  ' },
    });
    expect(first).toMatchObject({ result: { created: true } });
    const pageId = (first as { result: { pageId: string } }).result.pageId;
    await ask(app, {
      id: '2',
      method: 'pages.watch',
      params: { ids: [pageId] },
    });
    expect(
      await ask(app, {
        id: '3',
        method: 'inbox.add',
        params: { text: 'Call Ann' },
      }),
    ).toMatchObject({ result: { pageId, created: false } });
    expect(
      await ask(app, { id: '4', method: 'inbox.add', params: { text: '   ' } }),
    ).toMatchObject({ error: { code: 'invalid_params' } });

    // The desktop's windows share one connection, so the caller hears it all.
    expect(events).toEqual([
      { type: 'event', event: 'pages.changed', data: {} },
      {
        type: 'event',
        event: 'page.updated',
        data: { id: pageId, update: expect.any(String) },
      },
    ]);
    app.close();
  });

  it('serves the pages that mention a task and tells every client', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const writer = await connect(host.url);
    const reader = await connect(host.url);
    const events = new Map<WebSocket, unknown[]>([
      [writer, []],
      [reader, []],
    ]);
    const waiting = new Map<string, (result: unknown) => void>();
    for (const [socket, seen] of events) {
      socket.on('message', (data) => {
        const message = JSON.parse(data.toString()) as {
          type: string;
          id?: string;
          result?: unknown;
        };
        if (message.type === 'event') seen.push(message);
        else waiting.get(message.id!)?.(message.result);
      });
    }
    let next = 0;
    const request = (socket: WebSocket, method: string, params: unknown) =>
      new Promise<unknown>((resolve) => {
        const id = String(next++);
        waiting.set(id, resolve);
        socket.send(JSON.stringify({ id, method, params }));
      });
    const page = (
      (await request(writer, 'pages.create', { title: 'Plan' })) as {
        id: string;
      }
    ).id;
    const task = (
      (await request(writer, 'tasks.create', { title: 'Ship' })) as {
        id: string;
      }
    ).id;

    const doc = new Y.Doc();
    const paragraph = new Y.XmlElement('paragraph');
    const chip = new Y.XmlElement('taskMention');
    chip.setAttribute('taskId', task);
    paragraph.insert(0, [chip]);
    doc.getXmlFragment('content').insert(0, [paragraph]);
    await request(writer, 'pages.update', {
      id: page,
      update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64'),
    });
    expect(await request(reader, 'tasks.mentions', { id: task })).toEqual([
      { id: page, title: 'Plan' },
    ]);
    // A description as Markdown, with chips by their current titles.
    const description = new Y.Doc();
    const line = new Y.XmlElement('paragraph');
    const text = new Y.XmlText();
    text.insert(0, 'See ');
    const link = new Y.XmlElement('pageLink');
    link.setAttribute('pageId', page);
    line.insert(0, [text, link]);
    description.getXmlFragment('content').insert(0, [line]);
    await request(writer, 'tasks.update', {
      id: task,
      update: Buffer.from(Y.encodeStateAsUpdate(description)).toString(
        'base64',
      ),
    });
    expect(await request(reader, 'tasks.markdown', { id: task })).toEqual({
      markdown: `See [Plan](ariadne:page/${page})`,
    });
    const expected = {
      type: 'event',
      event: 'taskMentions.changed',
      data: { ids: [task] },
    };
    const mentionEvents = (socket: WebSocket) =>
      events
        .get(socket)!
        .filter(
          (event) =>
            (event as { event: string }).event === 'taskMentions.changed',
        );
    expect(mentionEvents(writer)).toEqual([expected]);
    expect(mentionEvents(reader)).toEqual([expected]);
    expect(HostEvent.parse(expected)).toEqual(expected);
    writer.close();
    reader.close();
  });

  it('creates pages from templates and tells the caller too', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const app = await connect(host.url);
    app.on('error', () => {});
    const events: string[] = [];
    const answers = new Map<string, (response: RpcResponse) => void>();
    app.on('message', (data) => {
      const message = JSON.parse(data.toString()) as { type: string };
      if (message.type === 'event') events.push(HostEvent.parse(message).event);
      else {
        const response = RpcResponse.parse(message);
        if (response.id !== null) answers.get(response.id)?.(response);
      }
    });
    const ask = (message: { id: string; method: string; params?: unknown }) =>
      new Promise<RpcResponse>((resolve) => {
        answers.set(message.id, resolve);
        app.send(JSON.stringify(message));
      });

    const created = await ask({
      id: '1',
      method: 'pages.createFromTemplate',
      params: { template: { kind: 'starter', id: 'game-design-doc' } },
    });
    expect(created).toMatchObject({
      result: {
        page: { title: 'Game design doc', isTemplate: false, parentId: null },
        tasksCreated: 3,
      },
    });
    expect(events).toContain('pages.changed');
    expect(events).toContain('tasks.changed');

    const id = (created as { result: { page: { id: string } } }).result.page.id;
    expect(
      await ask({
        id: '2',
        method: 'pages.setTemplate',
        params: { id, isTemplate: true },
      }),
    ).toMatchObject({ result: { id, isTemplate: true } });
    expect(
      await ask({
        id: '3',
        method: 'pages.createFromTemplate',
        params: { template: { kind: 'page', id } },
      }),
    ).toMatchObject({ result: { tasksCreated: 3 } });
    expect(
      await ask({
        id: '4',
        method: 'pages.createFromTemplate',
        params: { template: { kind: 'starter', id: 'nope' } },
      }),
    ).toMatchObject({ error: { code: 'invalid_params' } });
    app.close();
  });

  it('serves tasks and tells other clients about changes', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const writer = await connect(host.url);
    const reader = await connect(host.url);
    const seenByReader: unknown[] = [];
    let answered: () => void = () => {};
    reader.on('message', (data) => {
      const message = JSON.parse(data.toString()) as { type: string };
      if (message.type === 'event') seenByReader.push(HostEvent.parse(message));
      else answered();
    });
    const seenByWriter: unknown[] = [];
    writer.on('message', (data) => {
      const message = JSON.parse(data.toString()) as { type: string };
      if (message.type === 'event') seenByWriter.push(message);
    });

    const created = await call(writer, {
      id: '1',
      method: 'tasks.create',
      params: { title: 'Write the design doc' },
    });
    expect(created).toMatchObject({
      result: { key: 'T-1', status: 'todo', title: 'Write the design doc' },
    });
    const taskId = (created as { result: { id: string } }).result.id;
    await call(writer, {
      id: '2',
      method: 'tasks.move',
      params: { id: taskId, status: 'done', index: 0 },
    });
    const doc = new Y.Doc();
    doc.getXmlFragment('content').insert(0, [new Y.XmlText('Notes')]);
    const update = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
    await call(writer, {
      id: '3',
      method: 'tasks.update',
      params: { id: taskId, update },
    });
    expect(await call(writer, { id: '4', method: 'tasks.list' })).toMatchObject(
      { result: [{ id: taskId, status: 'done' }] },
    );
    expect(
      await call(writer, {
        id: '5',
        method: 'tasks.rename',
        params: { id: '00000000-0000-4000-8000-000000000000', title: 'x' },
      }),
    ).toMatchObject({
      error: { code: 'bad_request', message: 'Task not found' },
    });
    await call(writer, {
      id: '6',
      method: 'tasks.delete',
      params: { id: taskId },
    });
    await new Promise<void>((resolve) => {
      answered = resolve;
      reader.send(JSON.stringify({ id: 'h', method: 'health' }));
    });

    const changed = { type: 'event', event: 'tasks.changed', data: {} };
    expect(seenByReader).toEqual([
      changed,
      changed,
      { type: 'event', event: 'task.updated', data: { id: taskId, update } },
      changed,
    ]);
    expect(seenByWriter).toEqual([]);
    writer.close();
    reader.close();
  });

  it('serves projects and tells other clients, also when pages leave one', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const writer = await connect(host.url);
    const reader = await connect(host.url);
    const seenByReader: string[] = [];
    let answered: () => void = () => {};
    reader.on('message', (data) => {
      const message = JSON.parse(data.toString()) as { type: string };
      if (message.type === 'event')
        seenByReader.push(HostEvent.parse(message).event);
      else answered();
    });

    const created = await call(writer, {
      id: '1',
      method: 'projects.create',
      params: { name: 'Game', icon: '🎮', folders: [dir] },
    });
    expect(created).toMatchObject({
      result: { name: 'Game', folders: [{ path: dir }] },
    });
    const projectId = (created as { result: { id: string } }).result.id;
    expect(
      await call(writer, {
        id: '2',
        method: 'pages.create',
        params: { title: 'Design', projectId },
      }),
    ).toMatchObject({ result: { projectId } });
    expect(
      await call(writer, {
        id: '3',
        method: 'tasks.create',
        params: { title: 'Build', projectId },
      }),
    ).toMatchObject({ result: { projectId } });
    expect(
      await call(writer, {
        id: '4',
        method: 'projects.addFolder',
        params: { id: projectId, path: 'relative' },
      }),
    ).toMatchObject({
      error: {
        code: 'bad_request',
        message: 'A linked folder needs a full path',
      },
    });
    await call(writer, {
      id: '5',
      method: 'projects.delete',
      params: { id: projectId },
    });
    expect(await call(writer, { id: '6', method: 'pages.list' })).toMatchObject(
      { result: [{ title: 'Design', projectId: null }] },
    );
    await new Promise<void>((resolve) => {
      answered = resolve;
      reader.send(JSON.stringify({ id: 'h', method: 'health' }));
    });
    expect(seenByReader).toEqual([
      'projects.changed',
      'pages.changed',
      'tasks.changed',
      'tasks.changed',
      'pages.changed',
      'projects.changed',
    ]);
    writer.close();
    reader.close();
  });

  it('runs Claude Code over RPC and streams events to clients that watch', async () => {
    let watched: () => void = () => {};
    const gate = new Promise<void>((resolve) => (watched = resolve));
    const runQuery: RunQuery = ({ prompt }) => {
      async function* run(): AsyncGenerator<SDKMessage> {
        for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
          await gate;
          yield {
            type: 'assistant',
            message: { content: [{ type: 'text', text: 'Hello from Claude' }] },
            parent_tool_use_id: null,
            session_id: 'session-rpc',
          } as unknown as SDKMessage;
          yield {
            type: 'result',
            subtype: 'success',
            is_error: false,
            result: 'Done',
            num_turns: 1,
            total_cost_usd: 0.1,
            user_message_uuids: [message.uuid],
            session_id: 'session-rpc',
          } as unknown as SDKMessage;
        }
      }
      return run();
    };
    host = await startHost({
      token: TOKEN,
      databasePath: ':memory:',
      port: 0,
      runQuery,
    });
    const starter = await connect(host.url);
    const watcher = await connect(host.url);
    const other = await connect(host.url);
    const heard = (socket: WebSocket) => {
      const events: HostEvent[] = [];
      socket.on('message', (data) => {
        const message = JSON.parse(data.toString()) as { type: string };
        if (message.type === 'event') events.push(HostEvent.parse(message));
      });
      return events;
    };
    const byWatcher = heard(watcher);
    const byOther = heard(other);
    const request = (
      socket: WebSocket,
      id: string,
      method: string,
      params: unknown,
    ) =>
      new Promise<RpcResponse>((resolve) => {
        const listen = (data: Buffer) => {
          const message = JSON.parse(data.toString()) as { id?: string };
          if (message.id !== id) return;
          socket.off('message', listen);
          resolve(RpcResponse.parse(message));
        };
        socket.on('message', listen);
        socket.send(JSON.stringify({ id, method, params }));
      });

    const project = await request(starter, '1', 'projects.create', {
      name: 'Game',
      folders: [dir],
    });
    const projectId = (project as { result: { id: string } }).result.id;
    // The watcher can only follow a run it knows; it learns of it from
    // `runs.changed` and watches it before the first turn ends.
    const ended = new Promise<string>((resolve) => {
      watcher.on('message', (data) => {
        const message = JSON.parse(data.toString()) as {
          event?: string;
          data?: { run?: { id: string; status: string } };
        };
        if (message.event !== 'runs.changed') return;
        const run = message.data!.run!;
        if (run.status === 'running')
          void request(watcher, `w-${run.id}`, 'runs.watch', {
            ids: [run.id],
          }).then(() => watched());
        if (run.status === 'done') resolve(run.id);
      });
    });
    const started = await request(starter, '2', 'runs.start', {
      projectId,
      prompt: 'Say hello',
    });
    expect(started).toMatchObject({
      result: { status: 'running', folder: dir, permissionMode: 'acceptEdits' },
    });
    const runId = await ended;

    const read = await request(starter, '3', 'runs.get', { id: runId });
    expect(read).toMatchObject({
      result: {
        run: { status: 'done', sessionId: 'session-rpc', costUsd: 0.1 },
        more: false,
        files: [],
      },
    });
    const events = (read as { result: { events: { kind: string }[] } }).result
      .events;
    expect(events.map((event) => event.kind)).toEqual([
      'user',
      'text',
      'result',
    ]);
    expect(
      await request(starter, '4', 'runs.list', { projectId }),
    ).toMatchObject({ result: [{ id: runId }] });
    expect(
      await request(starter, '5', 'runs.start', {
        projectId,
        folder: '/not/linked',
        prompt: 'x',
      }),
    ).toMatchObject({
      error: {
        code: 'bad_request',
        message: 'That folder is not linked to this project',
      },
    });

    // Everyone hears about the run; only the watcher gets its events.
    expect(byOther.some((event) => event.event === 'runs.changed')).toBe(true);
    expect(byOther.some((event) => event.event === 'run.events')).toBe(false);
    expect(byWatcher.some((event) => event.event === 'run.events')).toBe(true);
    starter.close();
    watcher.close();
    other.close();
  });

  it('sets task priority, due date and labels over RPC', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const client = await connect(host.url);
    let next = 0;
    const request = async (
      socket: WebSocket,
      method: string,
      params?: unknown,
    ) =>
      (
        (await call(socket, { id: String(next++), method, params })) as {
          result: unknown;
        }
      ).result;
    const task = (await request(client, 'tasks.create', { title: 'Ship' })) as {
      id: string;
    };
    const label = (await request(client, 'taskLabels.create', {
      name: '  Release ',
    })) as { id: string; name: string; color: string };
    expect(label).toMatchObject({ name: 'Release', color: 'red' });
    expect(
      await request(client, 'tasks.setFields', {
        id: task.id,
        priority: 'urgent',
        dueDate: '2026-12-11',
        labels: [label.id],
      }),
    ).toMatchObject({
      priority: 'urgent',
      dueDate: '2026-12-11',
      labels: [label.id],
    });
    expect(
      await call(client, {
        id: 'bad',
        method: 'tasks.setFields',
        params: { id: task.id, dueDate: '11/12/2026' },
      }),
    ).toMatchObject({ error: { code: 'invalid_params' } });
    expect(
      await request(client, 'taskLabels.update', {
        id: label.id,
        color: 'teal',
      }),
    ).toMatchObject({ color: 'teal' });
    expect(await request(client, 'taskLabels.list')).toEqual([
      { id: label.id, name: 'Release', color: 'teal' },
    ]);
    await request(client, 'taskLabels.delete', { id: label.id });
    expect(await request(client, 'tasks.list')).toMatchObject([
      { id: task.id, priority: 'urgent', labels: [] },
    ]);
    client.close();
  });

  it('keeps favourites and recent items and tells the other clients', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const writer = await connect(host.url);
    const reader = await connect(host.url);
    const created = await call(writer, {
      id: '1',
      method: 'pages.create',
      params: { title: 'Plans' },
    });
    const pageId = (created as { result: { id: string } }).result.id;
    const event = new Promise<unknown>((resolve) =>
      reader.on('message', (data) => {
        const message = JSON.parse(data.toString()) as { event?: string };
        if (message.event === 'shortcuts.changed') resolve(message);
      }),
    );

    expect(
      await call(writer, {
        id: '2',
        method: 'shortcuts.star',
        params: { kind: 'page', id: pageId, starred: true },
      }),
    ).toMatchObject({
      result: { favourites: [{ kind: 'page', id: pageId, title: 'Plans' }] },
    });
    expect(await event).toEqual({
      type: 'event',
      event: 'shortcuts.changed',
      data: {},
    });
    await call(writer, {
      id: '3',
      method: 'shortcuts.opened',
      params: { kind: 'page', id: pageId },
    });
    expect(await call(reader, { id: '4', method: 'shortcuts.list' })).toEqual({
      type: 'response',
      id: '4',
      result: {
        favourites: [{ kind: 'page', id: pageId, title: 'Plans' }],
        recent: [{ kind: 'page', id: pageId, title: 'Plans' }],
      },
    });
    writer.close();
    reader.close();
  });

  it('tells the app when agents cannot reach the workspace', async () => {
    // Another program already holds the MCP port.
    const blocker = createServer();
    await new Promise<void>((resolve) =>
      blocker.listen(0, '127.0.0.1', resolve),
    );
    const taken = (blocker.address() as AddressInfo).port;
    try {
      host = await startHost({
        token: TOKEN,
        databasePath: ':memory:',
        port: 0,
        mcp: { token: 'm'.repeat(43), port: taken },
      });
      expect(host.mcpUrl).toBeUndefined();
      const app = await connect(host.url);
      app.on('error', () => undefined);
      expect(await call(app, { id: '1', method: 'health' })).toMatchObject({
        result: {
          status: 'ok',
          agentAccess: { status: 'off', reason: `port ${taken} is in use` },
        },
      });
      app.close();
    } finally {
      await new Promise((resolve) => blocker.close(resolve));
    }
  });

  it('tells the app where agents reach the workspace', async () => {
    host = await startHost({
      token: TOKEN,
      databasePath: ':memory:',
      port: 0,
      mcp: { token: 'm'.repeat(43), port: 0 },
    });
    const app = await connect(host.url);
    app.on('error', () => undefined);
    expect(await call(app, { id: '1', method: 'health' })).toMatchObject({
      result: { agentAccess: { status: 'on', url: host.mcpUrl } },
    });
    app.close();
  });

  it('shows the app a task an agent marks done over MCP', async () => {
    const mcpToken = 'm'.repeat(43);
    host = await startHost({
      token: TOKEN,
      databasePath: ':memory:',
      port: 0,
      mcp: { token: mcpToken, port: 0 },
    });
    const app = await connect(host.url);
    const created = await call(app, {
      id: '1',
      method: 'tasks.create',
      params: { title: 'Ship it' },
    });
    const taskId = (created as { result: { id: string } }).result.id;
    const changed = new Promise<unknown>((resolve) =>
      app.on('message', (data) => resolve(JSON.parse(data.toString()))),
    );

    const agent = new Client({ name: 'test', version: '1.0.0' });
    await agent.connect(
      new StreamableHTTPClientTransport(new URL(host.mcpUrl!), {
        requestInit: { headers: { Authorization: `Bearer ${mcpToken}` } },
      }),
    );
    try {
      await agent.callTool({
        name: 'update_task',
        arguments: { task: 'T-1', status: 'done' },
      });
    } finally {
      await agent.close();
    }
    expect(await changed).toEqual({
      type: 'event',
      event: 'tasks.changed',
      data: {},
    });
    expect(await call(app, { id: '2', method: 'tasks.list' })).toMatchObject({
      result: [{ id: taskId, status: 'done' }],
    });
    app.close();
  });

  it('lets the app restore a page from before an agent rewrote it', async () => {
    const mcpToken = 'm'.repeat(43);
    host = await startHost({
      token: TOKEN,
      databasePath: ':memory:',
      port: 0,
      mcp: { token: mcpToken, port: 0 },
      versionPauseMs: 20,
    });
    const app = await connect(host.url);
    const other = await connect(host.url);
    const seen = new Map<WebSocket, HostEvent[]>([
      [app, []],
      [other, []],
    ]);
    const waiting = new Map<string, (response: RpcResponse) => void>();
    for (const [socket, events] of seen) {
      socket.on('message', (data) => {
        const message = JSON.parse(data.toString()) as { type: string };
        if (message.type === 'event') events.push(HostEvent.parse(message));
        else {
          const response = RpcResponse.parse(message);
          waiting.get(response.id!)?.(response);
        }
      });
    }
    let next = 0;
    const request = async (
      socket: WebSocket,
      method: string,
      params: unknown,
    ) => {
      const id = String(next++);
      const response = await new Promise<RpcResponse>((resolve) => {
        waiting.set(id, resolve);
        socket.send(JSON.stringify({ id, method, params }));
      });
      if (!('result' in response)) throw new Error(response.error.message);
      return response.result as never;
    };
    const { id } = await request(app, 'pages.create', { title: 'Plan' });
    await request(app, 'pages.watch', { ids: [id] });
    await request(other, 'pages.watch', { ids: [id] });
    const doc = new Y.Doc();
    const paragraph = new Y.XmlElement('paragraph');
    paragraph.insert(0, [new Y.XmlText('Thomas wrote this')]);
    doc.getXmlFragment('content').insert(0, [paragraph]);
    await request(app, 'pages.update', {
      id,
      update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64'),
    });

    const agent = new Client({ name: 'test', version: '1.0.0' });
    await agent.connect(
      new StreamableHTTPClientTransport(new URL(host.mcpUrl!), {
        requestInit: { headers: { Authorization: `Bearer ${mcpToken}` } },
      }),
    );
    try {
      await agent.callTool({
        name: 'replace_in_page',
        arguments: { id, find: 'Thomas wrote this', replace: 'Agent rewrite' },
      });
    } finally {
      await agent.close();
    }
    // The agent's change becomes a version after the pause.
    await expect
      .poll(
        async () =>
          ((await request(app, 'pages.history', { id })) as unknown[]).length,
      )
      .toBe(2);
    const versions = (await request(app, 'pages.history', { id })) as {
      id: number;
      author: string;
    }[];
    expect(versions.map((v) => v.author)).toEqual(['agent', 'user']);
    const before = versions[1]!;
    const { state } = (await request(app, 'pages.version', {
      id,
      versionId: before.id,
    })) as { state: string };
    const preview = new Y.Doc();
    Y.applyUpdate(preview, Buffer.from(state, 'base64'));
    expect(preview.getXmlFragment('content').toString()).toContain(
      'Thomas wrote this',
    );

    const restored = (await request(app, 'pages.restore', {
      id,
      versionId: before.id,
    })) as { update: string };
    // The restoring client applies the returned update itself.
    Y.applyUpdate(doc, Buffer.from(restored.update, 'base64'));
    const { state: now } = (await request(app, 'pages.load', { id })) as {
      state: string;
    };
    const stored = new Y.Doc();
    Y.applyUpdate(stored, Buffer.from(now, 'base64'));
    expect(stored.getXmlFragment('content').toString()).toBe(
      '<paragraph>Thomas wrote this</paragraph>',
    );
    expect(doc.getXmlFragment('content').toString()).toBe(
      '<paragraph>Thomas wrote this</paragraph>',
    );
    const kinds = (socket: WebSocket) =>
      seen
        .get(socket)!
        .map((event) =>
          event.event === 'page.updated'
            ? `updated${event.data.by ? ` by ${event.data.by}` : ''}`
            : event.event,
        );
    // Both watchers hear of new versions; only the other one gets the
    // restore as an update. The agent's edit is marked, so editors can undo it.
    await expect.poll(() => kinds(other).at(-1)).toBe('page.versions');
    expect(kinds(app)).toContain('updated by ai');
    expect(kinds(app)).not.toContain('updated');
    expect(kinds(app).at(-1)).toBe('page.versions');
    expect(kinds(other).filter((kind) => kind.startsWith('updated'))).toEqual([
      'updated',
      'updated by ai',
      'updated',
    ]);
    app.close();
    other.close();
  });

  it('streams chat replies only to the client that asked', async () => {
    host = await startHost({
      token: TOKEN,
      databasePath: ':memory:',
      port: 0,
      aiModel: () =>
        new MockLanguageModelV4({
          doStream: async () => ({
            stream: simulateReadableStream({
              chunks: [
                { type: 'text-start', id: 't' },
                { type: 'text-delta', id: 't', delta: 'Hi there' },
                { type: 'text-end', id: 't' },
                {
                  type: 'finish',
                  finishReason: { unified: 'stop', raw: 'stop' },
                  usage: {
                    inputTokens: {
                      total: 1,
                      noCache: 1,
                      cacheRead: 0,
                      cacheWrite: 0,
                    },
                    outputTokens: { total: 1, text: 1, reasoning: 0 },
                  },
                },
              ],
            }),
          }),
        }),
    });
    const asker = await connect(host.url);
    const other = await connect(host.url);
    const stored = await call(asker, {
      id: 'k',
      method: 'ai.setKey',
      params: { provider: 'anthropic', key: 'sk-ant-secret-9876' },
    });
    expect(stored).toEqual({
      type: 'response',
      id: 'k',
      result: { id: 'anthropic', hasKey: true, keyHint: '9876' },
    });

    const seenByOther: unknown[] = [];
    other.on('message', (data) => seenByOther.push(data.toString()));
    const events: unknown[] = [];
    const finished = new Promise<void>((resolve) => {
      asker.on('message', (data) => {
        const message = JSON.parse(data.toString()) as {
          type: string;
          event?: string;
        };
        if (message.type !== 'event') return;
        events.push(HostEvent.parse(message));
        if (message.event === 'ai.finished') resolve();
      });
    });
    const chatId = '22222222-2222-4222-8222-222222222222';
    asker.send(
      JSON.stringify({
        id: 'c',
        method: 'ai.chat',
        params: {
          chatId,
          provider: 'anthropic',
          model: 'claude-haiku-5-5',
          messages: [{ role: 'user', content: 'Hello' }],
        },
      }),
    );
    await finished;
    expect(events).toEqual([
      {
        type: 'event',
        event: 'ai.delta',
        data: { chatId, text: 'Hi there' },
      },
      { type: 'event', event: 'ai.finished', data: { chatId } },
    ]);
    expect(seenByOther).toEqual([]);
    asker.close();
    other.close();
  });
});

function randomText(length: number): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz ';
  let text = '';
  for (let i = 0; i < length; i++)
    text += alphabet[(i * 7919) % alphabet.length];
  return text;
}
