import type { AddedConnection } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import type { SpawnCodex } from '../codex/codex.ts';
import { fakeCodex } from './codex-stand-in.ts';
import {
  create,
  fakeClaude,
  projectId,
  settled,
  useRunsFixture,
} from './runs-test-setup.ts';

useRunsFixture();

const WORK: AddedConnection = {
  id: 'claude-0a1b2c3d',
  harness: 'claude',
  name: 'Work',
  folder: '/home/ada/.claude-work',
  own: false,
};

/** Connections as a store would find them; removing one empties it. */
function connections(...list: AddedConnection[]) {
  const kept = new Map(list.map((one) => [one.id as string, one]));
  return {
    find: (id: string) => kept.get(id),
    remove: (id: string) => kept.delete(id),
  };
}

describe('runs on a connection', () => {
  it('starts Claude Code with the connection’s sign-in folder, and replies keep it', async () => {
    const claude = fakeClaude(() => []);
    const runs = create(claude, { connections: connections(WORK) });
    const run = await runs.start({
      projectId,
      prompt: 'Fix the jump',
      harness: 'claude',
      connection: WORK.id,
      permissionMode: 'acceptEdits',
    });
    expect(run.connection).toBe(WORK.id);
    await settled(runs, run.id);
    await runs.reply(run.id, 'Now the landing');
    await settled(runs, run.id);

    expect(claude.calls).toHaveLength(2);
    for (const options of claude.calls) {
      expect(options.env?.['CLAUDE_CONFIG_DIR']).toBe(WORK.folder);
      // Nothing the host inherited can point it at another sign-in.
      expect(options.env).toHaveProperty('CODEX_HOME', undefined);
      expect(options.env).toHaveProperty(
        'CLAUDE_SECURESTORAGE_CONFIG_DIR',
        undefined,
      );
    }
    expect(claude.calls[1]?.resume).toBe('session-1');
  });

  it('leaves a run on the harness’s own connection as it was', async () => {
    const claude = fakeClaude(() => []);
    const runs = create(claude, { connections: connections(WORK) });
    const run = await runs.start({
      projectId,
      prompt: 'Fix the jump',
      harness: 'claude',
      permissionMode: 'acceptEdits',
    });
    expect(run.connection).toBe('claude');
    await settled(runs, run.id);
    expect(claude.calls[0]?.env).not.toHaveProperty('CLAUDE_CONFIG_DIR');
    expect(claude.calls[0]?.env?.['PATH']).toBe('/bin');
  });

  it('starts Codex with the connection’s own folder', async () => {
    const codex = fakeCodex(() => {});
    const envs: (Record<string, string | undefined> | undefined)[] = [];
    const spawn: SpawnCodex = (path, options) => {
      envs.push(options.env);
      return codex.spawn(path, options);
    };
    const runs = create(
      fakeClaude(() => []),
      {
        codex: { path: () => Promise.resolve('/found/codex'), spawn },
        connections: connections({
          id: 'codex-9f8e7d6c',
          harness: 'codex',
          name: 'Work',
          folder: '/home/ada/.codex-work',
          own: false,
        }),
      },
    );
    const run = await runs.start({
      projectId,
      prompt: 'Fix the jump',
      harness: 'codex',
      connection: 'codex-9f8e7d6c',
      permissionMode: 'acceptEdits',
    });
    await settled(runs, run.id);
    expect(envs[0]?.['CODEX_HOME']).toBe('/home/ada/.codex-work');
  });

  it('refuses another agent’s connection and one that was removed', async () => {
    const runs = create(
      fakeClaude(() => []),
      {
        connections: connections(WORK),
      },
    );
    const start = (harness: 'claude' | 'codex', connection: string) =>
      runs.start({
        projectId,
        prompt: 'Fix the jump',
        harness,
        connection: connection as typeof WORK.id,
        permissionMode: 'acceptEdits',
      });
    await expect(start('codex', WORK.id)).rejects.toThrow(
      'That connection is not for this agent',
    );
    await expect(start('claude', 'claude-ffffffff')).rejects.toThrow(
      'That connection was removed',
    );
    expect(runs.list()).toEqual([]);
  });

  it('fails a reply once its connection is removed, never falling back', async () => {
    const claude = fakeClaude(() => []);
    const kept = connections(WORK);
    const runs = create(claude, { connections: kept });
    const run = await runs.start({
      projectId,
      prompt: 'Fix the jump',
      harness: 'claude',
      connection: WORK.id,
      permissionMode: 'acceptEdits',
    });
    await settled(runs, run.id);
    kept.remove(WORK.id);
    await runs.reply(run.id, 'Now the landing');
    const ended = await settled(runs, run.id);
    expect(ended.status).toBe('failed');
    expect(ended.error).toContain('The connection this run used was removed');
    expect(claude.calls).toHaveLength(1);
  });
});
