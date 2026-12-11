import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  COPILOT,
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
  projectId,
  settled,
  until,
  useRunsFixture,
} from './runs-test-setup.ts';

// Copilot CLI runs as a third ACP agent: the ACP harness itself is tested
// with Gemini CLI in acp-runs.test.ts; these check what differs.

useRunsFixture();

const noClaude = fakeClaude(() => []);

const MODE = 'https://agentclientprotocol.com/protocol/session-modes#';

let home: string;

beforeEach(() => {
  home = join(dir, 'home');
  mkdirSync(home, { recursive: true });
});

function withAgent(prompt: AcpPrompt, options: FakeAcpOptions = {}) {
  const agent = fakeAcp(prompt, { ...COPILOT, ...options });
  const runs = create(noClaude, {
    acp: { find: agent.find, spawn: agent.spawn, home },
  });
  return { agent, runs };
}

const start = (
  runs: ReturnType<typeof create>,
  permissionMode: 'ask' | 'acceptEdits' | 'plan' = 'ask',
  model?: string,
) =>
  runs.start({
    projectId,
    prompt: 'Fix the jump',
    harness: 'copilot',
    permissionMode,
    ...(model ? { model } : {}),
  });

/** Variables that would sign it in some other way than its own login. */
const TOKENS = {
  COPILOT_GITHUB_TOKEN: 'gho_secret',
  GH_TOKEN: 'gho_secret',
  GITHUB_TOKEN: 'ghp_secret',
  COPILOT_PROVIDER_BASE_URL: 'https://api.example.com/v1',
  COPILOT_PROVIDER_API_KEY: 'sk-secret',
  COPILOT_PROVIDERS_CONFIG: '/tmp/providers.json',
  COPILOT_OFFLINE: 'true',
  COPILOT_ALLOW_ALL: 'true',
};

describe('Copilot CLI runs', () => {
  it('starts `copilot --acp --stdio` on the user’s own login, without tokens or keys', async () => {
    Object.assign(process.env, TOKENS);
    try {
      const { agent, runs } = withAgent((_text, tools) => {
        says(tools, 'Fixed the jump.', 'm1');
      });
      const run = await start(runs);
      expect(run.harness).toBe('copilot');
      const done = await settled(runs, run.id);
      expect(done).toMatchObject({ status: 'done', error: null });
      const events = runs.read(run.id).events;
      // The note names the model it uses, Auto by default.
      expect(events[1]).toMatchObject({
        text: 'Copilot CLI 1.0.124 started with auto.',
      });
      expect(events.at(-1)).toMatchObject({ text: 'Fixed the jump.' });
      expect(agent.started[0]?.program.args).toEqual([
        'g.js',
        '--acp',
        '--stdio',
      ]);
      const { env } = agent.started[0]!;
      for (const name of Object.keys(TOKENS))
        expect(env[name], name).toBeUndefined();
      expect(agent.sent('authenticate')).toEqual([]);
      // Its agent mode asks, and the session starts in it with manual
      // approval: nothing to change.
      expect(agent.sent('session/set_mode')).toEqual([]);
      // Allow-all is set off even when it already is.
      expect(agent.sent('session/set_config_option')).toHaveLength(1);
    } finally {
      for (const name of Object.keys(TOKENS)) delete process.env[name];
    }
  });

  it('sets its plan mode for a plan run', async () => {
    const { agent, runs } = withAgent(() => {});
    await settled(runs, (await start(runs, 'plan')).id);
    expect(agent.sent('session/set_mode')[0]?.params).toEqual({
      sessionId: 'session-1',
      modeId: `${MODE}plan`,
    });
  });

  it('keeps its agent mode for accept-edits and still asks before commands', async () => {
    const { agent, runs } = withAgent(async (_text, tools) => {
      await shell(tools, 'pnpm test', 'ok');
    });
    const { id } = await start(runs, 'acceptEdits');
    await until(runs, () => runs.get(id).pending.length === 1);
    expect(agent.sent('session/set_mode')).toEqual([]);
    runs.answer(id, runs.get(id).pending[0]!.requestId, true);
    expect((await settled(runs, id)).status).toBe('done');
  });

  it('switches a session that starts in Autopilot to its agent mode', async () => {
    const { agent, runs } = withAgent(() => {}, {
      currentMode: `${MODE}autopilot`,
    });
    await settled(runs, (await start(runs)).id);
    expect(agent.sent('session/set_mode')[0]?.params).toMatchObject({
      modeId: `${MODE}agent`,
    });
  });

  it('turns allow-all off before the first message', async () => {
    const { agent, runs } = withAgent(() => {}, {
      config: { model: 'auto', allow_all: 'on' },
    });
    const run = await settled(runs, (await start(runs)).id);
    expect(run.status).toBe('done');
    expect(agent.sent('session/set_config_option')[0]?.params).toEqual({
      sessionId: 'session-1',
      configId: 'allow_all',
      value: 'off',
    });
    const methods = agent.requests.map(({ method }) => method);
    expect(methods.indexOf('session/set_config_option')).toBeLessThan(
      methods.indexOf('session/prompt'),
    );
  });

  it('turns allow-all off again in a session it loads for a reply', async () => {
    const { agent, runs } = withAgent((_text, tools) => says(tools, 'Ok'), {
      config: { allow_all: 'on' },
    });
    const { id } = await start(runs);
    await settled(runs, id);
    await runs.reply(id, 'the rest');
    expect((await settled(runs, id)).status).toBe('done');
    expect(agent.sent('session/load')).toHaveLength(1);
    const set = agent.sent('session/set_config_option');
    expect(set).toHaveLength(2);
    expect(set[1]?.params).toMatchObject({
      configId: 'allow_all',
      value: 'off',
    });
    const methods = agent.requests.map(({ method }) => method);
    expect(methods.lastIndexOf('session/set_config_option')).toBeLessThan(
      methods.lastIndexOf('session/prompt'),
    );
  });

  it('ends the run when allow-all cannot be turned off', async () => {
    const { agent, runs } = withAgent(() => {}, {
      config: { allow_all: 'on' },
      refusedConfig: ['allow_all'],
    });
    const run = await settled(runs, (await start(runs)).id);
    expect(run.status).toBe('failed');
    expect(run.error).toContain('Copilot CLI must ask before it acts, but');
    expect(run.error).toContain('allow_all setting did not change');
    expect(agent.sent('session/prompt')).toEqual([]);
  });

  it('ends the run when allow-all stays on after it answers', async () => {
    const { agent, runs } = withAgent(() => {}, {
      config: { allow_all: 'on' },
      stuckConfig: ['allow_all'],
    });
    const run = await settled(runs, (await start(runs)).id);
    expect(run.status).toBe('failed');
    expect(run.error).toContain('allow_all setting stayed on');
    expect(agent.sent('session/prompt')).toEqual([]);
  });

  it('refuses models the user brings before the agent starts', async () => {
    mkdirSync(join(home, '.copilot'), { recursive: true });
    writeFileSync(
      join(home, '.copilot', 'providers.json'),
      '{"providers":[{"id":"openai","baseUrl":"https://api.openai.com/v1"}]}',
    );
    const { agent, runs } = withAgent(() => {});
    const run = await settled(runs, (await start(runs)).id);
    expect(run.status).toBe('failed');
    expect(run.error).toContain('models you bring yourself');
    expect(agent.started).toEqual([]);
  });

  it('says how to sign in when it is not signed in', async () => {
    const { runs } = withAgent(() => {}, { authRequired: true });
    const run = await settled(runs, (await start(runs)).id);
    expect(run.status).toBe('failed');
    expect(run.error).toBe(
      'Copilot CLI is not signed in: run `copilot login` in a terminal and sign in with your GitHub account, then reply to try again.',
    );
  });

  it('lists the models a session names, without asking anything', async () => {
    const { agent, runs } = withAgent(() => {});
    expect(await runs.models('copilot')).toEqual([
      { id: 'auto', label: 'Auto' },
      { id: 'claude-sonnet-4.6', label: 'Claude Sonnet 4.6' },
      { id: 'gpt-5.4', label: 'GPT-5.4' },
    ]);
    expect(agent.sent('session/new')).toHaveLength(1);
    expect(agent.sent('session/prompt')).toEqual([]);
    expect(agent.killed).toBe(1);
    // Kept: the picker does not start it again.
    await runs.models('copilot');
    expect(agent.started).toHaveLength(1);
  });

  it('lists no models when it is not signed in', async () => {
    const { runs } = withAgent(() => {}, { authRequired: true });
    expect(await runs.models('copilot')).toEqual([]);
  });

  it('switches to the picked model before the first message, and says so', async () => {
    const { agent, runs } = withAgent((_text, tools) => {
      says(tools, 'Fixed.', 'm1');
    });
    const run = await start(runs, 'ask', 'gpt-5.4');
    expect(run.model).toBe('gpt-5.4');
    expect(await settled(runs, run.id)).toMatchObject({ status: 'done' });
    const set = agent.sent('session/set_config_option').map((r) => r.params);
    // The model first, then allow-all held off.
    expect(set).toEqual([
      { sessionId: 'session-1', configId: 'model', value: 'gpt-5.4' },
      { sessionId: 'session-1', configId: 'allow_all', value: 'off' },
    ]);
    expect(runs.read(run.id).events[1]).toMatchObject({
      text: 'Copilot CLI 1.0.124 started with gpt-5.4.',
    });
    // A reply resumes the session on the same model.
    await runs.reply(run.id, 'And the fall');
    expect((await settled(runs, run.id)).status).toBe('done');
    expect(agent.sent('session/load')).toHaveLength(1);
    expect(
      agent
        .sent('session/set_config_option')
        .filter((r) => r.params['configId'] === 'model')
        .map((r) => r.params['value']),
    ).toEqual(['gpt-5.4', 'gpt-5.4']);
  });

  it('switches the model before its plan mode, so the switch can’t undo it', async () => {
    const { agent, runs } = withAgent(() => {});
    await settled(runs, (await start(runs, 'plan', 'gpt-5.4')).id);
    const order = agent.requests
      .map((r) =>
        r.method === 'session/set_config_option'
          ? `config:${String(r.params['configId'])}`
          : r.method,
      )
      .filter((m) => m.startsWith('config:') || m === 'session/set_mode');
    expect(order).toEqual([
      'config:model',
      'session/set_mode',
      'config:allow_all',
    ]);
  });

  it('ends the run when the picked model is not offered', async () => {
    const { agent, runs } = withAgent(() => {});
    const run = await start(runs, 'ask', 'gpt-4');
    const done = await settled(runs, run.id);
    expect(done.status).toBe('failed');
    expect(done.error).toMatch(
      /^Copilot CLI could not switch to gpt-4: its model setting did not change \(Invalid modelId 'gpt-4'.*Start a new run with another model\.$/,
    );
    expect(agent.sent('session/prompt')).toEqual([]);
  });
});
