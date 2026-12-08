import { HOST_CONNECTION_FILE } from '@ariadne/contracts';
import { startHost, type RunningHost } from '@ariadne/host';
import { createHostToken, writeConnectionFile } from '@ariadne/host/token';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HostLauncher } from './host-launcher.ts';

const hostEntry = createRequire(import.meta.url).resolve('@ariadne/host/main');

let dir: string;
let launcher: HostLauncher | undefined;
let external: RunningHost | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-launcher-'));
});

afterEach(async () => {
  await launcher?.stop();
  launcher = undefined;
  await external?.close();
  external = undefined;
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function makeLauncher(): HostLauncher {
  launcher = new HostLauncher({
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
});
