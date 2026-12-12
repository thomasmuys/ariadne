import { describe, expect, it } from 'vitest';
import { cleanOutput, runInstaller } from './install-run.ts';
import { typicalMs } from '../../../../test-fixtures/timing.ts';

describe('cleanOutput', () => {
  it('takes out colours and cursor moves, and makes progress redraws lines', () => {
    expect(
      cleanOutput(
        '\x1b[1;32mDone\x1b[0m\r\n10%\r50%\r\x1b]0;title\x07ok\x00\n',
      ),
    ).toBe('Done\n10%\n50%\nok\n');
  });

  it('stays fast on a long run of escape characters', () => {
    expect(
      typicalMs(() => {
        cleanOutput('\x1b['.repeat(200_000) + '\x1b]'.repeat(200_000));
      }),
    ).toBeLessThan(1000);
  });
});

describe.skipIf(process.platform === 'win32')('runInstaller', () => {
  const sh = (script: string) => ({
    command: '/bin/sh',
    args: ['-c', script],
    pathFirst: [],
  });
  const signal = () => new AbortController().signal;

  it('passes on what it prints as it comes, and its exit code', async () => {
    const heard: string[] = [];
    const ended = await runInstaller(
      sh('printf "\\033[32mDownloading\\033[0m\\n"; echo oops >&2; exit 3'),
      {
        env: process.env,
        onOutput: (text) => heard.push(text),
        signal: signal(),
      },
    );
    expect(ended).toEqual({
      code: 3,
      failure: undefined,
      log: expect.stringContaining('Downloading\n') as string,
    });
    expect(heard.join('')).toContain('oops');
  });

  it('puts the given folders first on PATH, and closes its input', async () => {
    const ended = await runInstaller(
      {
        ...sh('echo "$PATH"; read answer || echo no-input'),
        pathFirst: ['/first'],
      },
      {
        env: { PATH: '/usr/bin:/bin' },
        onOutput: () => undefined,
        signal: signal(),
      },
    );
    expect(ended.log).toBe('/first:/usr/bin:/bin\nno-input\n');
    expect(ended.code).toBe(0);
  });

  it('stops an installer that takes too long, with everything it started', async () => {
    const started = performance.now();
    const ended = await runInstaller(sh('sleep 30 | sleep 30'), {
      env: process.env,
      onOutput: () => undefined,
      signal: signal(),
      timeoutMs: 100,
    });
    expect(ended.code).toBeNull();
    expect(ended.failure).toBe(
      'The installer took more than 10 minutes, so Ariadne stopped it.',
    );
    // eslint-disable-next-line no-restricted-syntax -- not a speed check: the installer it stops would run for 30 s
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it('stops when the host closes', async () => {
    const closing = new AbortController();
    const run = runInstaller(sh('sleep 30'), {
      env: process.env,
      onOutput: () => undefined,
      signal: closing.signal,
    });
    closing.abort();
    expect((await run).failure).toBe(
      'Ariadne stopped the installer as it closed.',
    );
  });

  it('says so when the program cannot start', async () => {
    const ended = await runInstaller(
      { command: '/no/such/program', args: [], pathFirst: [] },
      { env: process.env, onOutput: () => undefined, signal: signal() },
    );
    expect(ended.failure).toMatch(/^The installer could not start: /);
  });
});
