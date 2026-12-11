import { startHost, type RunningHost } from '@ariadne/host';
import { createHostToken } from '@ariadne/host/token';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import type { HostEvent } from '@ariadne/contracts';
import {
  HostClient,
  messageText,
  type HostConnectionState,
} from './host-client.ts';

let host: RunningHost | undefined;
let client: HostClient | undefined;

afterEach(async () => {
  client?.stop();
  client = undefined;
  await host?.close();
  host = undefined;
});

describe('messageText', () => {
  it('reads every form a ws message comes in', () => {
    const json = '{"id":"1"}';
    expect(messageText(Buffer.from(json))).toBe(json);
    expect(messageText([Buffer.from('{"id"'), Buffer.from(':"1"}')])).toBe(
      json,
    );
    expect(messageText(new TextEncoder().encode(json).buffer)).toBe(json);
  });
});

function waitFor(
  c: HostClient,
  status: HostConnectionState['status'],
): Promise<HostConnectionState> {
  if (c.state.status === status) return Promise.resolve(c.state);
  return new Promise((resolve) => {
    const off = c.onState((state) => {
      if (state.status === status) {
        off();
        resolve(state);
      }
    });
  });
}

describe('HostClient', { timeout: 20_000 }, () => {
  it('reconnects when the host restarts, without being recreated', async () => {
    const token = createHostToken();
    host = await startHost({ databasePath: ':memory:', token, port: 0 });
    const port = host.port;
    const url = host.url;

    client = new HostClient({
      endpoint: async () => ({ url, token }),
      initialRetryMs: 20,
      maxRetryMs: 100,
    });
    const states: string[] = [];
    client.onState((state) => states.push(state.status));
    client.start();

    const first = await waitFor(client, 'connected');
    expect(await client.call('health')).toMatchObject({ status: 'ok' });

    await host.close();
    host = undefined;
    await waitFor(client, 'reconnecting');
    await expect(client.call('health')).rejects.toThrow(/Not connected/);

    host = await startHost({ databasePath: ':memory:', token, port });
    const second = await waitFor(client, 'connected');

    expect(await client.call('health')).toMatchObject({ status: 'ok' });
    expect(second).not.toEqual(first);
    expect(states).toContain('reconnecting');
  });

  it('keeps retrying with a capped delay and reports why', async () => {
    client = new HostClient({
      endpoint: () => Promise.reject(new Error('host is down')),
      initialRetryMs: 5,
      maxRetryMs: 20,
    });
    const delays: number[] = [];
    const reasons = new Set<string | undefined>();
    const fourRetries = new Promise<void>((resolve) => {
      client?.onState((state) => {
        if (state.status !== 'reconnecting') return;
        delays.push(state.retryInMs);
        reasons.add(state.reason);
        if (delays.length === 4) resolve();
      });
    });
    client.start();
    await fourRetries;
    expect(delays).toEqual([5, 10, 20, 20]);
    expect([...reasons]).toEqual(['host is down']);
  });

  it('keeps retrying when the endpoint is not a valid address', async () => {
    client = new HostClient({
      endpoint: async () => ({ url: 'not a url', token: createHostToken() }),
      initialRetryMs: 5,
      maxRetryMs: 10,
    });
    const secondAttempt = new Promise<void>((resolve) => {
      client?.onState((state) => {
        if (state.status === 'reconnecting' && state.attempt === 2) resolve();
      });
    });
    client.start();
    await secondAttempt;
    expect(client.state).toMatchObject({ status: 'reconnecting' });
  });

  it('drops a connection whose host stops answering pings', async () => {
    // A server that accepts the connection and answers health, but never pongs.
    const server = new WebSocketServer({
      host: '127.0.0.1',
      port: 0,
      autoPong: false,
    });
    await new Promise((resolve) => server.once('listening', resolve));
    server.on('connection', (socket) => {
      socket.on('message', (data) => {
        const { id } = JSON.parse(data.toString()) as { id: string };
        socket.send(
          JSON.stringify({
            type: 'response',
            id,
            result: {
              status: 'ok',
              protocolVersion: 1,
              hostVersion: '0.0.0',
              startedAt: '2026-12-08T20:00:00Z',
            },
          }),
        );
      });
    });
    const { port } = server.address() as AddressInfo;
    try {
      client = new HostClient({
        endpoint: async () => ({
          url: `ws://127.0.0.1:${port}`,
          token: createHostToken(),
        }),
        heartbeatMs: 30,
        initialRetryMs: 1000,
      });
      client.start();
      await waitFor(client, 'connected');
      await waitFor(client, 'reconnecting');
    } finally {
      client?.stop();
      for (const socket of server.clients) socket.terminate();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('does not connect with the wrong token', async () => {
    host = await startHost({
      databasePath: ':memory:',
      token: createHostToken(),
      port: 0,
    });
    const url = host.url;
    client = new HostClient({
      endpoint: async () => ({ url, token: createHostToken() }),
      initialRetryMs: 10,
      maxRetryMs: 20,
    });
    client.start();
    await waitFor(client, 'reconnecting');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(client.state.status).toBe('reconnecting');
  });
  it("passes on events the host pushes about other clients' changes", async () => {
    const token = createHostToken();
    host = await startHost({ databasePath: ':memory:', token, port: 0 });
    const url = host.url;
    client = new HostClient({ endpoint: async () => ({ url, token }) });
    const other = new HostClient({ endpoint: async () => ({ url, token }) });
    try {
      const events: HostEvent[] = [];
      client.onEvent((event) => events.push(event));
      client.start();
      other.start();
      await waitFor(client, 'connected');
      await waitFor(other, 'connected');

      const page = await other.call('pages.create', { title: 'Shared' });
      await client.call('pages.watch', { ids: [page.id] });
      await other.call('pages.update', { id: page.id, update: 'AAA=' });
      // An answer to our own call arrives after the earlier events.
      await client.call('health');
      expect(events).toEqual([
        {
          type: 'event',
          event: 'pages.changed',
          data: {
            version: 1,
            rows: {
              changed: [expect.objectContaining({ id: page.id })],
              removed: [],
            },
            trash: false,
          },
        },
        {
          type: 'event',
          event: 'page.updated',
          data: { id: page.id, update: 'AAA=' },
        },
      ]);
    } finally {
      other.stop();
    }
  });
});
