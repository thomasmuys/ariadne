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
    client.start();
    const state = await waitFor(client, 'reconnecting');
    expect(state).toMatchObject({ attempt: 1 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(client.state).toMatchObject({ status: 'reconnecting' });
    expect((client.state as { attempt: number }).attempt).toBeGreaterThan(1);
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
