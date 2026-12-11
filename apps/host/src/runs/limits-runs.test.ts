import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { fakeCodex } from './codex-stand-in.ts';
import {
  assistant,
  create,
  fakeClaude,
  projectId,
  settled,
  usage,
  useRunsFixture,
} from './runs-test-setup.ts';

useRunsFixture();

/** 18:30 UTC on 2026-12-11, in seconds, as both tools send it. */
const RESET_S = Date.parse('2026-12-11T18:30:00.000Z') / 1000;

const rateLimitEvent = (info: Record<string, unknown>) =>
  ({
    type: 'rate_limit_event',
    rate_limit_info: info,
    uuid: '6c1d8a9e-2f4b-4c3d-9e8f-1a2b3c4d5e6f',
    session_id: 'session-1',
  }) as unknown as SDKMessage;

const accounts = () =>
  usage.limits.limits({ range: '30d', names: (id) => id, outside: true })
    .accounts;

describe('limits reported by agent runs', () => {
  it("keeps Claude Code's windows for the run's account", async () => {
    const runs = create(
      fakeClaude(function* () {
        yield rateLimitEvent({
          status: 'allowed',
          rateLimitType: 'five_hour',
          utilization: 0.42,
          resetsAt: RESET_S,
        });
        yield assistant({ type: 'text', text: 'Done.' });
      }),
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix it',
      permissionMode: 'acceptEdits',
    });
    expect((await settled(runs, id)).status).toBe('done');
    expect(accounts()).toEqual([
      expect.objectContaining({
        tool: 'claude',
        account: 'claude',
        windows: [
          expect.objectContaining({
            name: 'Five hours',
            usedPercent: 42,
            resetsAt: '2026-12-11T18:30:00.000Z',
          }),
        ],
      }),
    ]);
    expect(usage.limits.runLimit(id)).toBeNull();
  });

  it('says which limit stopped a run, and when it resets', async () => {
    const runs = create(
      fakeClaude(
        function* () {
          yield rateLimitEvent({
            status: 'rejected',
            rateLimitType: 'seven_day',
            utilization: 1,
            resetsAt: RESET_S,
          });
        },
        { isError: true },
      ),
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix it',
      permissionMode: 'acceptEdits',
    });
    expect((await settled(runs, id)).status).toBe('failed');
    expect(usage.limits.runLimit(id)).toEqual({
      tool: 'claude',
      window: 'Week',
      resetsAt: '2026-12-11T18:30:00.000Z',
    });
    expect(
      usage.limits.limits({ range: '30d', names: (n) => n, outside: true })
        .hits,
    ).toMatchObject([{ window: 'Week', runs: 1 }]);
  });

  it('counts no run stopped when its turn ended well or failed later', async () => {
    const runs = create(
      fakeClaude(
        function* (text) {
          if (text === 'Fix it')
            yield rateLimitEvent({
              status: 'rejected',
              rateLimitType: 'five_hour',
              utilization: 1,
              resetsAt: RESET_S,
            });
          yield assistant({ type: 'text', text: 'Done.' });
        },
        { isError: (text) => text === 'Then this' },
      ),
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix it',
      permissionMode: 'acceptEdits',
    });
    expect((await settled(runs, id)).status).toBe('done');
    await runs.reply(id, 'Then this');
    expect((await settled(runs, id)).status).toBe('failed');
    expect(usage.limits.runLimit(id)).toBeNull();
    expect(
      usage.limits.limits({ range: '30d', names: (n) => n, outside: true })
        .hits,
    ).toMatchObject([{ window: 'Five hours', runs: 0 }]);
  });

  it('keeps the windows Codex reports while it works', async () => {
    const codex = fakeCodex(
      (_text, tools) => {
        tools.notify('account/rateLimits/updated', {
          rateLimits: {
            limitId: 'codex',
            primary: {
              usedPercent: 100,
              windowDurationMins: 300,
              resetsAt: RESET_S,
            },
            secondary: null,
          },
        });
      },
      { status: 'failed' },
    );
    const runs = create(
      fakeClaude(() => []),
      {
        codex: {
          path: () => Promise.resolve('/bin/codex'),
          spawn: codex.spawn,
        },
      },
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix it',
      harness: 'codex',
      permissionMode: 'acceptEdits',
    });
    await settled(runs, id);
    expect(accounts()).toEqual([
      expect.objectContaining({
        tool: 'codex',
        account: 'codex',
        windows: [
          expect.objectContaining({ name: 'Five hours', status: 'reached' }),
        ],
      }),
    ]);
    expect(usage.limits.runLimit(id)).toMatchObject({ window: 'Five hours' });
  });
});
