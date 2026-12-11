import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { fakeCodex } from '../runs/codex-stand-in.ts';
import { CodexLimitReader } from './codex-limits.ts';
import { UsageStore } from './store.ts';

const ADDED = 'codex-a1b2c3d4';

let database: OpenedDatabase;
let usage: UsageStore;
let clock: number;

beforeEach(() => {
  database = openDatabase(':memory:');
  usage = new UsageStore(database.db, () => new Date('2026-12-11T17:00:00Z'));
  clock = 0;
});

afterEach(() => database.close());

const answer = (usedPercent: number) => ({
  rateLimits: {
    limitId: 'codex',
    primary: { usedPercent, windowDurationMins: 300, resetsAt: null },
    secondary: { usedPercent: 3, windowDurationMins: 10_080, resetsAt: null },
    planType: 'plus',
  },
});

function reader(codex: ReturnType<typeof fakeCodex>, installed = true) {
  const path = installed ? '/bin/codex' : undefined;
  return new CodexLimitReader({
    codex: { path: () => Promise.resolve(path), spawn: codex.spawn, env: {} },
    connections: {
      list: () => [{ id: ADDED, harness: 'codex' }],
      find: (id) =>
        id === ADDED
          ? {
              id: ADDED,
              harness: 'codex',
              folder: '/home/ada/.codex-work',
              name: 'Work',
              own: false,
            }
          : undefined,
    },
    limits: usage.limits,
    now: () => clock,
  });
}

const listed = () =>
  usage.limits.limits({ range: '30d', names: (id) => id, outside: true })
    .accounts;

describe('CodexLimitReader', () => {
  it("reads each Codex account's windows, signed in as that account", async () => {
    const codex = fakeCodex(() => {}, { rateLimits: answer(91) });
    await reader(codex).refresh();
    expect(listed().map((account) => account.account)).toEqual([
      'codex',
      ADDED,
    ]);
    expect(listed()[0]).toMatchObject({
      plan: 'Plus plan',
      windows: [
        { name: 'Five hours', usedPercent: 91 },
        { name: 'Week', usedPercent: 3 },
      ],
    });
    expect(codex.processes).toBe(2);
    expect(codex.running).toBe(0);
  });

  it('reads an account at most once a minute, however often asked', async () => {
    const codex = fakeCodex(() => {}, { rateLimits: answer(10) });
    const limits = reader(codex);
    await Promise.all([limits.refresh(), limits.refresh()]);
    clock = 30_000;
    await limits.refresh();
    expect(codex.processes).toBe(2);
    clock = 61_000;
    await limits.refresh();
    expect(codex.processes).toBe(4);
  });

  it('keeps why an account could not be read', async () => {
    const codex = fakeCodex(() => {}, {
      account: null,
      requiresOpenaiAuth: true,
    });
    await reader(codex).refresh();
    usage.limits.report({ tool: 'codex', account: 'codex' }, [
      {
        window: 'codex:primary',
        minutes: 300,
        label: null,
        usedPercent: 5,
        resetsAt: null,
        status: 'allowed',
        plan: null,
      },
    ]);
    // A report clears it; reading again fails again.
    expect(listed()[0]?.problem).toBeNull();
    clock = 61_000;
    await reader(codex).refresh();
    expect(listed()[0]?.problem).toBe(
      'Codex is not signed in: run `codex login` in a terminal and choose Sign in with ChatGPT.',
    );
  });

  it('starts nothing when Codex is not installed', async () => {
    const codex = fakeCodex(() => {}, { rateLimits: answer(10) });
    await reader(codex, false).refresh();
    expect(codex.processes).toBe(0);
  });
});
