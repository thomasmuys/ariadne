import { ConnectionStatus, type LocalServer } from '@ariadne/contracts';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { AcpAccess } from '../acp/acp-access.ts';
import {
  ANTIGRAVITY_CLI,
  COPILOT_CLI,
  GEMINI_CLI,
  type AcpAgent,
} from '../acp/acp-agents.ts';
import { fakeCodex } from '../runs/codex-stand-in.ts';
import {
  connectionStatuses,
  forSettings,
  type ConnectionAccess,
} from './connection-status.ts';

describe('forSettings', () => {
  it('asks to check again instead of replying', () => {
    expect(
      forSettings(
        'Codex is not signed in: run `codex login`, then reply to try again.',
      ),
    ).toBe('Codex is not signed in: run `codex login`, then check again.');
  });
});

describe.skipIf(process.platform === 'win32')('connectionStatuses', () => {
  const dir = mkdtempSync(join(tmpdir(), 'connection-status-'));
  const home = join(dir, 'home');
  mkdirSync(join(home, '.gemini'), { recursive: true });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function standIn(name: string, script: string): string {
    const path = join(dir, name);
    writeFileSync(path, `#!/bin/sh\n${script}\n`);
    chmodSync(path, 0o755);
    return path;
  }

  /** A tool that prints `version` and answers `auth status` with `auth`. */
  const tool = (name: string, version: string, auth = '{}') =>
    standIn(
      name,
      `[ "$1" = "--version" ] && { echo "${version}"; exit 0; }
[ "$*" = "auth status --json" ] && { echo '${auth}'; exit 0; }
exit 2`,
    );

  const acp = (
    agent: AcpAgent,
    program: string | undefined,
    problem?: string,
  ): AcpAccess => ({
    agent: { ...agent, signInProblem: () => Promise.resolve(problem) },
    find: () =>
      Promise.resolve(program ? { command: program, args: [] } : undefined),
    spawn: () => {
      throw new Error('not started');
    },
    env: {},
  });

  const server = (fields: Partial<LocalServer>) => ({
    server: () =>
      Promise.resolve({
        url: 'http://localhost:11434/v1',
        models: [],
        error: null,
        ...fields,
      }),
  });

  function access(fields: Partial<ConnectionAccess> = {}): ConnectionAccess {
    const none = () => Promise.resolve(undefined);
    return {
      claude: { claudePath: none, env: {} },
      codex: { path: none, spawn: fakeCodex(() => {}).spawn, env: {} },
      acp: {
        gemini: acp(GEMINI_CLI, undefined),
        antigravity: acp(ANTIGRAVITY_CLI, undefined),
        copilot: acp(COPILOT_CLI, undefined),
      },
      local: server({
        error: 'Nothing answered at http://localhost:11434/v1.',
      }),
      home,
      ...fields,
    };
  }

  it('lists every connection, each not installed with Install and its install page', async () => {
    const rows = await connectionStatuses(access());
    expect(rows.map((row) => row.id)).toEqual([
      'claude',
      'codex',
      'gemini',
      'antigravity',
      'copilot',
      'local',
    ]);
    expect(rows[0]).toEqual({
      id: 'claude',
      found: null,
      version: null,
      signedIn: null,
      account: null,
      problem: 'Claude Code is not installed on this computer.',
      fixes: [
        { kind: 'run', tool: 'claude', action: 'install', version: null },
        { kind: 'install', url: 'https://code.claude.com/docs/en/setup' },
      ],
    });
    expect(rows[2]?.fixes[0]).toEqual({
      kind: 'run',
      tool: 'gemini',
      action: 'install',
      version: null,
    });
    // Antigravity CLI waits for a check on the real CLI (#671).
    expect(rows[3]?.fixes).toEqual([
      { kind: 'install', url: 'https://antigravity.google/docs/cli/install' },
    ]);
    expect(rows[4]?.fixes).toEqual([
      {
        kind: 'install',
        url: 'https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli',
      },
    ]);
    expect(rows[5]).toMatchObject({
      found: 'http://localhost:11434/v1',
      problem: 'Nothing answered at http://localhost:11434/v1.',
      fixes: [{ kind: 'install', url: 'https://ollama.com/download' }],
    });
  });

  it('shows Claude Code signed in, with its version and account', async () => {
    const path = tool(
      'claude-in',
      '2.1.341 (Claude Code)',
      '{"loggedIn":true,"authMethod":"claude.ai","email":"ada@example.com","subscriptionType":"max"}',
    );
    const [claude] = await connectionStatuses(
      access({ claude: { claudePath: () => Promise.resolve(path), env: {} } }),
    );
    expect(claude).toEqual({
      id: 'claude',
      found: path,
      version: '2.1.341',
      signedIn: true,
      account: 'ada@example.com · Max plan',
      problem: null,
      fixes: [{ kind: 'signOut', command: 'claude auth logout' }],
    });
  });

  it('warns when Claude Code says its sign-in ends within days', async () => {
    const path = tool(
      'claude-ending',
      '2.1.345 (Claude Code)',
      '{"loggedIn":true,"authMethod":"claude.ai","loginExpiresAt":"2026-12-20T12:00:00.000Z"}',
    );
    const at = (now: string) =>
      connectionStatuses(
        access({
          claude: { claudePath: () => Promise.resolve(path), env: {} },
          now: () => new Date(now),
        }),
      ).then((rows) => rows[0]);
    expect(await at('2026-12-01T00:00:00.000Z')).toMatchObject({
      signedIn: true,
      problem: null,
      fixes: [{ kind: 'signOut', command: 'claude auth logout' }],
    });
    expect(await at('2026-12-11T00:00:00.000Z')).toMatchObject({
      signedIn: true,
      problem: null,
      warning:
        'This sign-in can end in 6 days. Sign in again to keep runs and replies working.',
      fixes: [
        { kind: 'signIn', command: 'claude auth login' },
        { kind: 'signOut', command: 'claude auth logout' },
      ],
    });
  });

  it('offers an update when a newer version is out, on the default row only', async () => {
    const path = tool(
      'claude-old',
      '2.1.3 (Claude Code)',
      '{"loggedIn":true,"authMethod":"claude.ai"}',
    );
    const asked: string[] = [];
    const rows = await connectionStatuses(
      access({
        claude: { claudePath: () => Promise.resolve(path), env: {} },
        latest: (tool) => {
          asked.push(tool);
          return Promise.resolve(tool === 'claude' ? '2.1.10' : undefined);
        },
      }),
      [
        {
          id: 'claude-0a1b2c3d',
          harness: 'claude',
          name: 'Work',
          folder: join(dir, 'work'),
          own: true,
        },
      ],
    );
    expect(rows[0]?.fixes).toEqual([
      { kind: 'signOut', command: 'claude auth logout' },
      { kind: 'run', tool: 'claude', action: 'update', version: '2.1.10' },
    ]);
    expect(rows.find((row) => row.id === 'claude-0a1b2c3d')?.fixes).toEqual([
      {
        kind: 'signOut',
        command: `CLAUDE_CONFIG_DIR='${join(dir, 'work')}' claude auth logout`,
      },
    ]);
    // Antigravity CLI and the local server are never looked up.
    expect(asked.sort()).toEqual(['claude', 'codex', 'gemini']);
    const [same] = await connectionStatuses(
      access({
        claude: { claudePath: () => Promise.resolve(path), env: {} },
        latest: () => Promise.resolve('2.1.3'),
      }),
    );
    expect(same?.fixes).toEqual([
      { kind: 'signOut', command: 'claude auth logout' },
    ]);
  });

  it('offers to sign Claude Code in, or to update one that cannot say', async () => {
    const out = tool('claude-out', '2.1.0', '{"loggedIn":false}');
    const key = tool(
      'claude-key',
      '2.1.0',
      '{"loggedIn":true,"authMethod":"api_key","apiKeySource":"apiKeyHelper"}',
    );
    const old = tool('claude-old', '1.0.0', 'error: unknown command');
    const claudeFor = async (path: string) =>
      (
        await connectionStatuses(
          access({
            claude: { claudePath: () => Promise.resolve(path), env: {} },
          }),
        )
      )[0];
    const signIn = { kind: 'signIn', command: 'claude auth login' };
    expect(await claudeFor(out)).toMatchObject({
      signedIn: false,
      problem: 'Claude Code is not signed in.',
      fixes: [signIn],
    });
    expect(await claudeFor(key)).toMatchObject({
      signedIn: false,
      problem: expect.stringContaining(
        'API key (from apiKeyHelper)',
      ) as unknown,
      fixes: [{ kind: 'signOut', command: 'claude auth logout' }, signIn],
    });
    expect(await claudeFor(old)).toMatchObject({
      version: '1.0.0',
      signedIn: null,
      fixes: [{ kind: 'command', command: 'claude update', label: 'Update' }],
    });
  });

  it('checks each added connection in its own sign-in folder', async () => {
    // Answers as whoever is signed in to the folder it was started with.
    const path = standIn(
      'claude-folders',
      `[ "$1" = "--version" ] && { echo "2.1.341"; exit 0; }
case "$CLAUDE_CONFIG_DIR" in
  */work) echo '{"loggedIn":true,"authMethod":"claude.ai","email":"ada@work.example","subscriptionType":"team"}' ;;
  *new) echo '{"loggedIn":false}' ;;
  *) echo '{"loggedIn":true,"authMethod":"claude.ai","email":"ada@example.com","subscriptionType":"max"}' ;;
esac`,
    );
    const rows = await connectionStatuses(
      access({
        claude: {
          claudePath: () => Promise.resolve(path),
          env: { CLAUDE_CONFIG_DIR: '/inherited' },
        },
      }),
      [
        {
          id: 'claude-0a1b2c3d',
          harness: 'claude',
          name: 'Work',
          folder: join(dir, 'work'),
          own: false,
        },
        {
          id: 'claude-4e5f6a7b',
          harness: 'claude',
          name: 'New',
          folder: join(dir, "it's new"),
          own: true,
        },
      ],
    );
    expect(rows.map((row) => [row.id, row.account])).toEqual([
      ['claude', 'ada@example.com · Max plan'],
      ['codex', null],
      ['gemini', null],
      ['antigravity', null],
      ['copilot', null],
      ['local', null],
      ['claude-0a1b2c3d', 'ada@work.example · Team plan'],
      ['claude-4e5f6a7b', null],
    ]);
    expect(rows[7]?.fixes).toEqual([
      {
        kind: 'signIn',
        command: `CLAUDE_CONFIG_DIR='${join(dir, "it'\\''s new")}' claude auth login`,
      },
    ]);
  });

  it('cuts what a tool prints to fit, so one long field fails no row', async () => {
    const long = 'x'.repeat(90);
    const path = tool(
      'claude-long',
      `1.${'2'.repeat(300)}`,
      `{"loggedIn":true,"email":"${long}","orgName":"${long}","subscriptionType":"${long}"}`,
    );
    const [claude] = await connectionStatuses(
      access({ claude: { claudePath: () => Promise.resolve(path), env: {} } }),
    );
    expect(claude?.version).toHaveLength(100);
    expect(claude?.account?.length).toBeLessThanOrEqual(200);
    expect(ConnectionStatus.safeParse(claude).success).toBe(true);
  });

  it('reads Codex sign-in from its app server', async () => {
    const path = tool('codex', 'codex-cli 0.175.0');
    const signedIn = fakeCodex(() => {}, {
      account: { type: 'chatgpt', email: 'ada@example.com', planType: 'plus' },
    });
    const [, codex] = await connectionStatuses(
      access({
        codex: {
          path: () => Promise.resolve(path),
          spawn: signedIn.spawn,
          env: {},
        },
      }),
    );
    expect(codex).toMatchObject({
      found: path,
      version: '0.175.0',
      signedIn: true,
      account: 'ada@example.com · Plus plan',
      problem: null,
      fixes: [{ kind: 'signOut', command: 'codex logout' }],
    });
    expect(signedIn.sent('thread/start')).toEqual([]);

    const apiKey = fakeCodex(() => {}, { account: { type: 'apiKey' } });
    const [, keyed] = await connectionStatuses(
      access({
        codex: {
          path: () => Promise.resolve(path),
          spawn: apiKey.spawn,
          env: {},
        },
      }),
    );
    expect(keyed).toMatchObject({
      signedIn: false,
      account: null,
      problem: expect.stringContaining('then check again') as unknown,
      fixes: [
        { kind: 'signOut', command: 'codex logout' },
        { kind: 'signIn', command: 'codex login' },
      ],
    });
  });

  it('reads the ACP agents from their settings, without starting them', async () => {
    writeFileSync(
      join(home, '.gemini', 'google_accounts.json'),
      '{"active":"ada@example.com","old":[]}',
    );
    const gemini = tool('gemini', '0.73.0');
    const agy = tool('agy', '1.5.28');
    const copilot = tool('copilot', 'GitHub Copilot CLI 1.0.124.');
    const rows = await connectionStatuses(
      access({
        acp: {
          gemini: acp(GEMINI_CLI, gemini),
          antigravity: acp(ANTIGRAVITY_CLI, agy),
          copilot: acp(COPILOT_CLI, copilot),
        },
      }),
    );
    expect(rows[2]).toMatchObject({
      found: gemini,
      version: '0.73.0',
      signedIn: true,
      account: 'ada@example.com',
      problem: null,
    });
    // Its login is in the system keychain: only a test can tell.
    expect(rows[3]).toMatchObject({
      found: agy,
      version: '1.5.28',
      signedIn: null,
      account: null,
      problem: null,
    });
    expect(rows[4]).toMatchObject({
      found: copilot,
      version: '1.0.124',
      signedIn: null,
      problem: null,
    });

    const [, , refused] = await connectionStatuses(
      access({
        acp: {
          gemini: acp(
            GEMINI_CLI,
            gemini,
            'Gemini CLI is set up to use an API key, not your Google account: run `gemini` in a terminal, then reply to try again.',
          ),
          antigravity: acp(ANTIGRAVITY_CLI, undefined),
          copilot: acp(COPILOT_CLI, undefined),
        },
      }),
    );
    expect(refused).toMatchObject({
      signedIn: false,
      account: null,
      problem:
        'Gemini CLI is set up to use an API key, not your Google account: run `gemini` in a terminal, then check again.',
      fixes: [{ kind: 'command', command: 'gemini', label: 'Sign in' }],
    });
  });

  it('counts the local server’s models', async () => {
    const rows = await connectionStatuses(
      access({ local: server({ models: ['llama3.2', 'qwen3'] }) }),
    );
    expect(rows[5]).toMatchObject({
      account: '2 models',
      problem: null,
      fixes: [],
    });
    const [, , , , , empty] = await connectionStatuses(
      access({ local: server({}) }),
    );
    expect(empty?.problem).toContain('no models');
  });

  it('answers for a check that hangs or throws, without the others waiting', async () => {
    const rows = await connectionStatuses(
      access({
        claude: { claudePath: () => new Promise(() => {}), env: {} },
        codex: {
          path: () => Promise.reject(new Error('disk gone')),
          spawn: fakeCodex(() => {}).spawn,
          env: {},
        },
        timeoutMs: 50,
      }),
    );
    expect(rows[0]).toMatchObject({
      problem: 'Claude Code did not answer in time. Check again, or update it.',
      fixes: [{ kind: 'command', command: 'claude update', label: 'Update' }],
    });
    expect(rows[1]?.problem).toBe('Ariadne could not check Codex: disk gone');
  });
});
