import { startHost, type RunningHost } from '@ariadne/host';
import { createHostToken } from '@ariadne/host/token';
import { afterEach, describe, expect, it } from 'vitest';
import { HostClient, type HostConnectionState } from './host-client.ts';

let host: RunningHost | undefined;
let client: HostClient | undefined;

afterEach(async () => {
  client?.stop();
  client = undefined;
  await host?.close();
  host = undefined;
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

  it('keeps retrying with a capped delay while the host is away', async () => {
    client = new HostClient({
      endpoint: async () => ({
        url: 'ws://127.0.0.1:9',
        token: createHostToken(),
      }),
      initialRetryMs: 10,
      maxRetryMs: 40,
    });
    const delays: number[] = [];
    client.onState((state) => {
      if (state.status === 'reconnecting') delays.push(state.retryInMs);
    });
    client.start();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(delays.slice(0, 4)).toEqual([10, 20, 40, 40]);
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
});
