import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AppServer,
  AppServerError,
  lineSplitter,
  spawnCodex,
  type CodexChannel,
} from './app-server.ts';

describe('lineSplitter', () => {
  it('puts lines split over chunks back together, without line ends', () => {
    const lines: string[] = [];
    const take = lineSplitter((line) => lines.push(line));
    take('{"a":');
    take('1}\r\n\n{"b"');
    take(':2}\n{"c"');
    expect(lines).toEqual(['{"a":1}', '{"b":2}']);
  });

  it('drops a line too long to keep, then reads on', () => {
    const lines: string[] = [];
    const take = lineSplitter((line) => lines.push(line));
    const chunk = 'x'.repeat(1024 * 1024);
    for (let i = 0; i < 17; i += 1) take(chunk);
    take('tail\n{"ok":true}\n');
    expect(lines).toEqual(['{"ok":true}']);
  });
});

/** A channel the test speaks for Codex on. */
function channel() {
  const written: Record<string, unknown>[] = [];
  let listener: (line: string) => void = () => {};
  let exit: (value: { code: number | null; stderr: string }) => void = () => {};
  const fake: CodexChannel = {
    write: (line) => written.push(JSON.parse(line) as Record<string, unknown>),
    onLine: (next) => (listener = next),
    exited: new Promise((resolve) => (exit = resolve)),
    close: () => {},
    kill: () => {},
  };
  return {
    fake,
    written,
    say: (message: unknown) => listener(JSON.stringify(message)),
    exit: () => exit({ code: 1, stderr: '' }),
  };
}

describe('AppServer', () => {
  it('pairs answers with requests and passes on notifications', async () => {
    const io = channel();
    const notes: unknown[] = [];
    const server = new AppServer(io.fake, {
      notification: (method, params) => notes.push([method, params]),
      request: () => Promise.resolve(null),
    });
    const first = server.request('a', { x: 1 });
    const second = server.request('b', {});
    expect(io.written).toEqual([
      { method: 'a', id: 1, params: { x: 1 } },
      { method: 'b', id: 2, params: {} },
    ]);
    io.say({ id: 2, error: { code: -32602, message: 'Bad params' } });
    io.say({ id: 1, result: { ok: true } });
    io.say({ method: 'turn/started', params: { turn: {} } });
    io.say('not an object');
    await expect(first).resolves.toEqual({ ok: true });
    await expect(second).rejects.toEqual(
      new AppServerError('Bad params', -32602),
    );
    expect(notes).toEqual([['turn/started', { turn: {} }]]);
  });

  it('answers Codex’s own requests, with an error when the client throws', async () => {
    const io = channel();
    new AppServer(io.fake, {
      notification: () => {},
      request: (method) =>
        method === 'yes'
          ? Promise.resolve({ decision: 'accept' })
          : Promise.reject(new Error('No')),
    });
    io.say({ id: 'r1', method: 'yes', params: {} });
    io.say({ id: 7, method: 'no', params: {} });
    await new Promise((resolve) => setImmediate(resolve));
    expect(io.written).toEqual([
      { id: 'r1', result: { decision: 'accept' } },
      { id: 7, error: { code: -32601, message: 'No' } },
    ]);
  });

  it('hands a handler’s throw to `broken` instead of the output listener', () => {
    const io = channel();
    const broken: unknown[] = [];
    new AppServer(io.fake, {
      notification: () => {
        throw new Error('disk full');
      },
      request: () => Promise.resolve(null),
      broken: (error) => broken.push(error),
    });
    expect(() =>
      io.say({ method: 'item/completed', params: {} }),
    ).not.toThrow();
    expect(broken).toEqual([new Error('disk full')]);
  });

  it('fails waiting and later requests once Codex exits', async () => {
    const io = channel();
    const server = new AppServer(io.fake, {
      notification: () => {},
      request: () => Promise.resolve(null),
    });
    const waiting = server.request('a', {});
    io.exit();
    await expect(waiting).rejects.toThrow('Codex exited (1)');
    await expect(server.request('b', {})).rejects.toThrow('Codex has exited');
  });
});

describe.skipIf(process.platform === 'win32')('spawnCodex', () => {
  it('starts the program as an app server and speaks lines with it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ariadne-codex-'));
    try {
      const path = join(dir, 'codex');
      // Echoes its first argument, then each line it reads, then exits.
      writeFileSync(
        path,
        '#!/bin/sh\necho "{\\"arg\\":\\"$1\\"}"\nwhile read line; do echo "$line"; done\necho oops >&2\nexit 3\n',
      );
      chmodSync(path, 0o755);
      const codex = spawnCodex(path, {
        cwd: dir,
        env: { PATH: '/usr/bin:/bin' },
      });
      const lines: string[] = [];
      codex.onLine((line) => lines.push(line));
      codex.write('{"id":1}');
      codex.close();
      expect(await codex.exited).toEqual({ code: 3, stderr: 'oops\n' });
      expect(lines).toEqual(['{"arg":"app-server"}', '{"id":1}']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reports a program that cannot start', async () => {
    const codex = spawnCodex('/no/such/codex', { cwd: tmpdir(), env: {} });
    const { code, stderr } = await codex.exited;
    expect(code).toBeNull();
    expect(stderr).toContain('ENOENT');
  });
});
