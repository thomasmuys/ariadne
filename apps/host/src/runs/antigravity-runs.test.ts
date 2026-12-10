import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { ANTIGRAVITY_CLI } from '../acp/acp-agents.ts';
import {
  ANTIGRAVITY,
  fakeAcp,
  says,
  shell,
  type AcpPrompt,
  type FakeAcpOptions,
} from './acp-stand-in.ts';
import {
  create,
  dir,
  fakeClaude,
  folder,
  projectId,
  settled,
  until,
  useRunsFixture,
} from './runs-test-setup.ts';

// Antigravity CLI runs as a second ACP agent: the ACP harness itself is
// tested with Gemini CLI in acp-runs.test.ts; these check what differs.

useRunsFixture();

const noClaude = fakeClaude(() => []);

let home: string;

beforeEach(() => {
  home = join(dir, 'home');
  mkdirSync(home, { recursive: true });
});

/** Writes one of Antigravity's settings files under `home`. */
function settings(path: string[], text: string): void {
  mkdirSync(join(home, '.gemini', ...path.slice(0, -1)), { recursive: true });
  writeFileSync(join(home, '.gemini', ...path), text);
}

function withAgent(prompt: AcpPrompt, options: FakeAcpOptions = {}) {
  const agent = fakeAcp(prompt, { ...ANTIGRAVITY, ...options });
  const runs = create(noClaude, {
    acp: { find: agent.find, spawn: agent.spawn, home },
  });
  return { agent, runs };
}

const start = (
  runs: ReturnType<typeof create>,
  permissionMode: 'ask' | 'acceptEdits' | 'plan' = 'ask',
) =>
  runs.start({
    projectId,
    prompt: 'Fix the jump',
    harness: 'antigravity',
    permissionMode,
  });

describe('Antigravity CLI runs', () => {
  it('starts `agy acp` on the user’s own sign-in and records the run', async () => {
    process.env['GEMINI_API_KEY'] = 'secret';
    process.env['AGY_ADC_AUTH'] = 'true';
    try {
      const { agent, runs } = withAgent((_text, tools) => {
        says(tools, 'Fixed the jump.', 'm1');
      });
      const run = await start(runs);
      expect(run.harness).toBe('antigravity');
      const done = await settled(runs, run.id);
      expect(done).toMatchObject({ status: 'done', error: null });
      const events = runs.read(run.id).events;
      expect(events[1]).toMatchObject({
        text: 'Antigravity CLI 1.5.28 started.',
      });
      expect(events.at(-1)).toMatchObject({ text: 'Fixed the jump.' });
      expect(agent.started[0]?.program.args).toEqual(['g.js', 'acp']);
      const { env } = agent.started[0]!;
      expect(env['GEMINI_API_KEY']).toBeUndefined();
      expect(env['AGY_ADC_AUTH']).toBeUndefined();
      // Ariadne never picks one of the sign-ins it offers.
      expect(agent.sent('authenticate')).toEqual([]);
      // `default` asks; the session already starts in it.
      expect(agent.sent('session/set_mode')).toEqual([]);
    } finally {
      delete process.env['GEMINI_API_KEY'];
      delete process.env['AGY_ADC_AUTH'];
    }
  });

  it('sets its accept-edits mode and still asks before commands', async () => {
    const { agent, runs } = withAgent(async (_text, tools) => {
      await shell(tools, 'pnpm test', 'ok');
    });
    const { id } = await start(runs, 'acceptEdits');
    await until(runs, () => runs.get(id).pending.length === 1);
    expect(agent.sent('session/set_mode')[0]?.params).toEqual({
      sessionId: 'session-1',
      modeId: 'accept-edits',
    });
    runs.answer(id, runs.get(id).pending[0]!.requestId, true);
    expect((await settled(runs, id)).status).toBe('done');
  });

  it('switches a session that starts in Auto mode to one that asks', async () => {
    const { agent, runs } = withAgent(() => {}, { currentMode: 'auto' });
    await settled(runs, (await start(runs)).id);
    expect(agent.sent('session/set_mode')[0]?.params).toMatchObject({
      modeId: 'default',
    });
  });

  it('refuses a Gemini API key setting before the agent starts', async () => {
    settings(
      ['antigravity-cli', 'settings.json'],
      '{ "modelProvider": "gemini" }',
    );
    const { agent, runs } = withAgent(() => {});
    const run = await settled(runs, (await start(runs)).id);
    expect(run.status).toBe('failed');
    expect(run.error).toContain('Gemini API key');
    expect(run.error).toContain('run `agy` in a terminal');
    expect(agent.started).toEqual([]);
  });

  it('ignores a project folder’s settings, which Antigravity CLI never reads', async () => {
    mkdirSync(join(folder, '.gemini', 'antigravity-cli'), { recursive: true });
    writeFileSync(
      join(folder, '.gemini', 'antigravity-cli', 'settings.json'),
      '{"modelProvider": "gemini"}',
    );
    const { agent, runs } = withAgent(() => {});
    const run = await settled(runs, (await start(runs)).id);
    expect(run.status).toBe('done');
    expect(agent.started).toHaveLength(1);
  });

  it('refuses Application Default Credentials before the agent starts', async () => {
    settings(['config', 'config.json'], '{"userSettings":{"enableAdc":true}}');
    const { agent, runs } = withAgent(() => {});
    const run = await settled(runs, (await start(runs)).id);
    expect(run.error).toContain('Application Default Credentials');
    expect(agent.started).toEqual([]);
  });

  it('is not held back by Gemini CLI’s sign-in', async () => {
    settings(
      ['settings.json'],
      '{"security":{"auth":{"selectedType":"gemini-api-key"}}}',
    );
    const { runs } = withAgent(() => {});
    expect((await settled(runs, (await start(runs)).id)).status).toBe('done');
  });

  it('says to sign in with `agy` when it answers that it needs one', async () => {
    const { runs } = withAgent(() => {}, { authRequired: true });
    const run = await settled(runs, (await start(runs)).id);
    expect(run.error).toBe(
      `Antigravity CLI is not signed in: ${ANTIGRAVITY_CLI.signIn}`,
    );
  });
});
