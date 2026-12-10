import { describe, expect, it } from 'vitest';
import type { RpcHandlers } from '../rpc.ts';
import { DiagnosticsLog } from './log.ts';
import { startPhases, timeHandlers, timesItself } from './slow.ts';

/** A clock the test moves by hand. */
function clock() {
  let time = 0;
  return {
    now: () => time,
    pass: (ms: number) => (time += ms),
  };
}

const slowEntries = (log: DiagnosticsLog) =>
  log.list({ kind: 'slow', limit: 200 }).entries;

describe('timeHandlers', () => {
  it('logs a call over 200 ms with its method and time, never its params', async () => {
    const log = new DiagnosticsLog();
    const time = clock();
    const handlers = timeHandlers(
      {
        'pages.list': () => {
          time.pass(450);
          return [];
        },
        'tasks.list': async () => {
          await Promise.resolve();
          time.pass(250);
          return [];
        },
        'pages.search': () => {
          time.pass(150);
          return [];
        },
      } as unknown as RpcHandlers,
      log,
      time.now,
    );
    const call = (method: string, params: unknown) =>
      (
        handlers as unknown as Record<
          string,
          (params: unknown, context: unknown) => unknown
        >
      )[method]?.(params, undefined);

    expect(call('pages.list', {})).toEqual([]);
    await call('tasks.list', { projectId: 'secret project' });
    call('pages.search', { query: 'my diary' });

    const entries = slowEntries(log);
    expect(entries.map((e) => [e.source, e.level, e.message])).toEqual([
      ['host', 'info', 'tasks.list took 250 ms'],
      ['host', 'info', 'pages.list took 450 ms'],
    ]);
    expect(entries[1]?.details).toEqual({ method: 'pages.list', ms: '450' });
    expect(JSON.stringify(entries)).not.toContain('secret project');
  });

  it('logs a slow call that fails, and passes the failure on', async () => {
    const log = new DiagnosticsLog();
    const time = clock();
    const handlers = timeHandlers(
      {
        'pages.load': async () => {
          await Promise.resolve();
          time.pass(300);
          throw new Error('gone');
        },
      } as unknown as RpcHandlers,
      log,
      time.now,
    );
    await expect(
      (handlers['pages.load'] as (p: unknown, c: unknown) => Promise<unknown>)(
        { id: 'x' },
        undefined,
      ),
    ).rejects.toThrow('gone');
    expect(slowEntries(log).map((e) => e.message)).toEqual([
      'pages.load took 300 ms',
    ]);
  });

  it('logs a slow call that throws at once, and passes the error on', () => {
    const log = new DiagnosticsLog();
    const time = clock();
    const handlers = timeHandlers(
      {
        'pages.move': () => {
          time.pass(220);
          throw new Error('refused');
        },
      } as unknown as RpcHandlers,
      log,
      time.now,
    );
    expect(() =>
      (handlers['pages.move'] as (p: unknown, c: unknown) => unknown)(
        {},
        undefined,
      ),
    ).toThrow('refused');
    expect(slowEntries(log).map((e) => e.message)).toEqual([
      'pages.move took 220 ms',
    ]);
  });

  it('leaves out calls that wait on the network, a model or the user', () => {
    const log = new DiagnosticsLog();
    const time = clock();
    const handlers = timeHandlers(
      {
        'mail.sync': () => {
          time.pass(5000);
          return {};
        },
      } as unknown as RpcHandlers,
      log,
      time.now,
    );
    (handlers['mail.sync'] as (p: unknown, c: unknown) => unknown)(
      {},
      undefined,
    );
    expect(slowEntries(log)).toEqual([]);
    expect(timesItself('conversations.send')).toBe(false);
    expect(timesItself('pages.list')).toBe(true);
  });
});

describe('startPhases', () => {
  it('logs a start over a second with the time of each phase', () => {
    const log = new DiagnosticsLog();
    const time = clock();
    const phases = startPhases(time.now);
    time.pass(20);
    phases.phase('listen');
    time.pass(900);
    phases.phase('database');
    time.pass(300);
    phases.phase('features');
    phases.report(log);
    const [entry] = slowEntries(log);
    expect(entry?.message).toBe('Starting the host took 1220 ms');
    expect(entry?.details).toEqual({
      ms: '1220',
      'listen ms': '20',
      'database ms': '900',
      'features ms': '300',
    });
  });

  it('logs nothing for a quick start', () => {
    const log = new DiagnosticsLog();
    const time = clock();
    const phases = startPhases(time.now);
    time.pass(400);
    phases.phase('database');
    phases.report(log);
    expect(slowEntries(log)).toEqual([]);
  });
});
