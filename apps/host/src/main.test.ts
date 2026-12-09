import { HOST_CONNECTION_FILE } from '@ariadne/contracts';
import { fork, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHost, type RunningHost } from './server.ts';
import {
  createHostToken,
  readConnectionFile,
  writeConnectionFile,
} from './token.ts';

const MAIN = join(import.meta.dirname, 'main.ts');

let dir: string;
let child: ChildProcess | undefined;
let other: RunningHost | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-main-'));
});

afterEach(async () => {
  if (child && child.exitCode === null) child.kill();
  child = undefined;
  await other?.close();
  other = undefined;
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function launch(env: Record<string, string>): ChildProcess {
  child = fork(MAIN, {
    // Tests never download the search model.
    env: {
      ...process.env,
      ARIADNE_DATA_DIR: dir,
      ARIADNE_SEMANTIC_SEARCH: 'off',
      ...env,
    },
    stdio: 'pipe',
  });
  return child;
}

function ready(process: ChildProcess): Promise<{ url: string }> {
  return new Promise((resolve, reject) => {
    process.once('message', (message) => resolve(message as { url: string }));
    process.once('exit', (code) => reject(new Error(`exited with ${code}`)));
  });
}

function exited(process: ChildProcess): Promise<number | null> {
  return new Promise((resolve) => process.once('exit', resolve));
}

describe('host process', { timeout: 20_000 }, () => {
  it('writes the connection file and removes it on shutdown', async () => {
    const token = createHostToken();
    const host = launch({ ARIADNE_HOST_PORT: '0', ARIADNE_HOST_TOKEN: token });
    const { url } = await ready(host);

    const path = join(dir, HOST_CONNECTION_FILE);
    expect(readConnectionFile(path)).toEqual({ url, token, pid: host.pid });

    const exit = exited(host);
    host.send({ type: 'shutdown' });
    expect(await exit).toBe(0);
    expect(existsSync(path)).toBe(false);
  });

  it('refuses an invalid token from the environment', async () => {
    const host = launch({
      ARIADNE_HOST_PORT: '0',
      ARIADNE_HOST_TOKEN: 'short',
    });
    expect(await exited(host)).not.toBe(0);
    expect(existsSync(join(dir, HOST_CONNECTION_FILE))).toBe(false);
  });

  it('fails on a taken port without touching the running host’s file', async () => {
    const otherToken = createHostToken();
    other = await startHost({
      databasePath: ':memory:',
      token: otherToken,
      port: 0,
    });
    const path = join(dir, HOST_CONNECTION_FILE);
    const info = { url: other.url, token: otherToken, pid: process.pid };
    writeConnectionFile(path, info);

    const host = launch({ ARIADNE_HOST_PORT: String(other.port) });
    expect(await exited(host)).not.toBe(0);
    expect(readConnectionFile(path)).toEqual(info);
  });

  it('does not remove a connection file that a newer host replaced', async () => {
    const host = launch({ ARIADNE_HOST_PORT: '0' });
    await ready(host);
    const path = join(dir, HOST_CONNECTION_FILE);
    const newer = {
      url: 'ws://127.0.0.1:1',
      token: createHostToken(),
      pid: process.pid,
    };
    writeConnectionFile(path, newer);

    const exit = exited(host);
    host.send({ type: 'shutdown' });
    expect(await exit).toBe(0);
    expect(readConnectionFile(path)).toEqual(newer);
  });
});
