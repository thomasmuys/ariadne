import { HOST_CONNECTION_FILE, hostSubprotocols } from '@ariadne/contracts';
import { startHost, type RunningHost } from '@ariadne/host';
import { createHostToken, writeConnectionFile } from '@ariadne/host/token';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { HostClient, type HostConnectionState } from './host-client.ts';
import { HostLauncher } from './host-launcher.ts';

const hostEntry = createRequire(import.meta.url).resolve('@ariadne/host/main');
// Hosts started here inherit this, so tests never download the search model.
process.env.ARIADNE_SEMANTIC_SEARCH = 'off';
// ...and never take the app's own MCP port (47701) while it is open.
process.env.ARIADNE_MCP_PORT = '0';
const hangingHost = fileURLToPath(
  new URL('./test-fixtures/hanging-host.mjs', import.meta.url),
);

let dir: string;
let launcher: HostLauncher | undefined;
let external: RunningHost | undefined;
let client: HostClient | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-launcher-'));
});

afterEach(async () => {
  client?.stop();
  client = undefined;
  await launcher?.stop();
  launcher = undefined;
  await external?.close();
  external = undefined;
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function makeLauncher(): HostLauncher {
  launcher = new HostLauncher({
    hostOutput: 'ignore',
    dataDir: dir,
    hostEntry,
    nodePath: process.execPath,
    port: 0,
  });
  return launcher;
}

describe('HostLauncher', { timeout: 30_000 }, () => {
  it('starts a host when none is running and stops it again', async () => {
    const l = makeLauncher();
    const endpoint = await l.endpoint();
    expect(endpoint.url).toMatch(/^ws:\/\/127\.0\.0\.1:\d+$/);
    expect(l.ownsHost).toBe(true);
    expect(existsSync(join(dir, HOST_CONNECTION_FILE))).toBe(true);

    await l.stop();
    expect(l.ownsHost).toBe(false);
    expect(existsSync(join(dir, HOST_CONNECTION_FILE))).toBe(false);
  });

  it('reuses a running host found through host.json', async () => {
    const token = createHostToken();
    external = await startHost({ databasePath: ':memory:', token, port: 0 });
    writeConnectionFile(join(dir, HOST_CONNECTION_FILE), {
      url: external.url,
      token,
      pid: process.pid,
    });

    const l = makeLauncher();
    expect(await l.endpoint()).toEqual({ url: external.url, token });
    expect(l.ownsHost).toBe(false);
  });

  it('starts its own host when host.json is stale', async () => {
    writeConnectionFile(join(dir, HOST_CONNECTION_FILE), {
      url: 'ws://127.0.0.1:9',
      token: createHostToken(),
      pid: 1,
    });
    const l = makeLauncher();
    const endpoint = await l.endpoint();
    expect(endpoint.url).not.toBe('ws://127.0.0.1:9');
    expect(l.ownsHost).toBe(true);
  });

  it('starts only one host for concurrent requests', async () => {
    const l = makeLauncher();
    const [a, b] = await Promise.all([l.endpoint(), l.endpoint()]);
    expect(a).toEqual(b);
  });

  it('stops forking after repeated failed starts and says why', async () => {
    // Something that is not a host holds the port, so every start fails.
    const blocker = createServer();
    await new Promise<void>((resolve) =>
      blocker.listen(0, '127.0.0.1', resolve),
    );
    const port = (blocker.address() as AddressInfo).port;
    try {
      launcher = new HostLauncher({
        hostOutput: 'ignore',
        dataDir: dir,
        hostEntry,
        nodePath: process.execPath,
        port,
      });
      for (let i = 0; i < 3; i++) {
        await expect(launcher.endpoint()).rejects.toThrow(/exited/);
      }
      await expect(launcher.endpoint()).rejects.toThrow(
        /failed to start 3 times/,
      );
      expect(launcher.ownsHost).toBe(false);
    } finally {
      await new Promise((resolve) => blocker.close(resolve));
    }
  });

  it('returns its running child without checking or forking again', async () => {
    const l = makeLauncher();
    const first = await l.endpoint();
    rmSync(join(dir, HOST_CONNECTION_FILE));
    expect(await l.endpoint()).toEqual(first);
  });

  it('replaces its own host when it stops answering', async () => {
    launcher = new HostLauncher({
      hostOutput: 'ignore',
      dataDir: dir,
      hostEntry: hangingHost,
      nodePath: process.execPath,
      probeTimeoutMs: 1000,
    });
    const l = launcher;
    const states: HostConnectionState[] = [];
    client = new HostClient({
      endpoint: l.endpoint,
      heartbeatMs: 200,
      callTimeoutMs: 1000,
      initialRetryMs: 50,
      onUnresponsive: (endpoint) => l.reportUnresponsive(endpoint),
    });
    const connected = () =>
      new Promise<string>((resolve) => {
        const off = client!.onState((state) => {
          states.push(state);
          if (state.status === 'connected') {
            off();
            resolve(state.health.hostVersion);
          }
        });
      });
    const firstUp = connected();
    client.start();
    const firstPid = await firstUp;
    const first = await l.endpoint();

    // Freeze the host from a second connection.
    const secondUp = connected();
    const socket = new WebSocket(first.url, hostSubprotocols(first.token));
    // Killing the host resets this connection on Windows.
    socket.on('error', () => {});
    await new Promise((resolve) => socket.once('open', resolve));
    socket.send(JSON.stringify({ id: 'x', method: 'hang' }));

    const secondPid = await secondUp;
    socket.terminate();
    expect(secondPid).not.toBe(firstPid);
    expect(l.ownsHost).toBe(true);
    expect(states).toContainEqual(
      expect.objectContaining({
        status: 'reconnecting',
        reason: 'The host stopped answering; restarting it',
      }),
    );
  });

  it('still quits when its host has hung', async () => {
    launcher = new HostLauncher({
      hostOutput: 'ignore',
      dataDir: dir,
      hostEntry: hangingHost,
      nodePath: process.execPath,
      // A hung host never answers: no need to wait the usual five seconds.
      stopTimeoutMs: 200,
    });
    const { url, token } = await launcher.endpoint();
    const socket = new WebSocket(url, hostSubprotocols(token));
    socket.on('error', () => {});
    await new Promise((resolve) => socket.once('open', resolve));
    socket.send(JSON.stringify({ id: 'x', method: 'hang' }));
    await launcher.stop();
    expect(launcher.ownsHost).toBe(false);
    socket.terminate();
  });

  it('leaves a host it did not start alone', async () => {
    const token = createHostToken();
    external = await startHost({ databasePath: ':memory:', token, port: 0 });
    const l = makeLauncher();
    // The launcher runs a host of its own, but not this one.
    await l.endpoint();
    expect(l.ownsHost).toBe(true);
    expect(await l.reportUnresponsive({ url: external.url, token })).toBe(
      false,
    );
    expect(l.ownsHost).toBe(true);
  });

  describe('handing the host over before an update', () => {
    let agentMcpPort: number;

    beforeEach(async () => {
      agentMcpPort = await freePort();
    });

    function launcherFor(canOutliveApp: boolean, quietMs = 0): HostLauncher {
      return new HostLauncher({
        hostOutput: 'ignore',
        dataDir: dir,
        hostEntry,
        nodePath: process.execPath,
        port: 0,
        runtime: async () => ({
          hostEntry,
          nodePath: process.execPath,
          env: {
            ARIADNE_MCP_PORT: String(agentMcpPort),
            ARIADNE_AGENT_QUIET_MS: String(quietMs),
          },
          canOutliveApp,
        }),
      });
    }

    it('keeps the host up while an agent works, then lets the next app start its own', async () => {
      const old = launcherFor(true, 3000);
      const first = await old.endpoint();
      // An agent calls the MCP server, so the host counts it as at work.
      expect(await agentCall(agentMcpPort, dir)).toBe(401);
      expect(await agentCall(agentMcpPort, dir, true)).toBe(200);

      expect(await old.handOver()).toBe(true);
      expect(old.ownsHost).toBe(false);
      // The old app quits: its stop leaves the handed-over host alone.
      await old.stop();

      // The new version finds the old host still running.
      launcher = launcherFor(true);
      expect(await launcher.endpoint()).toEqual(first);
      expect(launcher.ownsHost).toBe(false);

      // Once the agent has been quiet, the old host stops on its own and the
      // new app starts a host of its own.
      await waitFor(() => !existsSync(join(dir, HOST_CONNECTION_FILE)), 10_000);
      const next = await launcher.endpoint();
      expect(next.url).not.toBe(first.url);
      expect(launcher.ownsHost).toBe(true);
    });

    it('can hand over a host that is still starting', async () => {
      launcher = launcherFor(true);
      const starting = launcher.endpoint();
      // Wait until the child exists, before it reports ready.
      await waitFor(() => launcher!.ownsHost, 5000);
      // A host still loading its modules answers only once it listens; on a
      // busy runner that takes longer than the app's 3 s default.
      expect(await launcher.handOver(10_000)).toBe(true);
      await expect(starting).resolves.toMatchObject({
        url: expect.any(String),
      });
      await waitFor(() => !existsSync(join(dir, HOST_CONNECTION_FILE)), 10_000);
    });

    it('runs the host in place when it fails to start from the copy', async () => {
      let calls = 0;
      launcher = new HostLauncher({
        hostOutput: 'ignore',
        dataDir: dir,
        hostEntry,
        nodePath: process.execPath,
        port: 0,
        runtime: async () => {
          calls++;
          return {
            hostEntry: join(dir, 'missing.mjs'),
            nodePath: process.execPath,
            canOutliveApp: true,
          };
        },
      });
      // One failure may pass; the second in a row turns the copy off.
      await expect(launcher.endpoint()).rejects.toThrow();
      await expect(launcher.endpoint()).rejects.toThrow();
      await launcher.endpoint();
      expect(launcher.ownsHost).toBe(true);
      // A host in place must stop with the app.
      expect(await launcher.handOver()).toBe(false);
      expect(calls).toBe(2);
    });

    it('declines for a host that must stop with the app', async () => {
      launcher = launcherFor(false);
      await launcher.endpoint();
      expect(await launcher.handOver()).toBe(false);
      expect(launcher.ownsHost).toBe(true);
    });
  });
});

/**
 * A free port below the ephemeral ranges (Linux from 32768, Windows from
 * 49152), so a port 0 server in another test cannot take it in the meantime.
 */
async function freePort(): Promise<number> {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 10_000);
    const free = await new Promise<boolean>((resolve) => {
      const server = createServer();
      server.once('error', () => resolve(false));
      server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
    });
    if (free) return port;
  }
}

/** One MCP call as an agent makes it; returns the HTTP status. */
async function agentCall(
  port: number,
  dataDir: string,
  withToken = false,
): Promise<number> {
  const token = withToken
    ? readFileSync(join(dataDir, 'mcp-token'), 'utf8').trim()
    : 'x'.repeat(43);
  const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'test', version: '1' },
      },
    }),
  });
  await response.text();
  return response.status;
}

async function waitFor(check: () => boolean, timeoutMs: number) {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > end) throw new Error('Timed out');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
