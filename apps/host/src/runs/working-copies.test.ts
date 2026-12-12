import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { typicalMsAsync } from '../../../../test-fixtures/timing.ts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { workspaceServer } from '../mcp.ts';
import { PageStore } from '../pages.ts';
import { cloudRepository, git } from './cloud-test-setup.ts';
import {
  create,
  database,
  dir,
  fakeClaude,
  folder,
  projectId,
  projects,
  tasks,
  until,
  useRunsFixture,
} from './runs-test-setup.ts';
import type { AgentRuns } from './runs.ts';

useRunsFixture();
let worktrees: string;
beforeEach(() => {
  cloudRepository();
  worktrees = join(dir, 'worktrees');
});

function service() {
  return create(
    fakeClaude(() => []),
    { worktrees },
  );
}

async function queued(runs: AgentRuns, prompt = 'Fix the jump') {
  const { id, branch } = await runs.start({
    projectId,
    prompt,
    permissionMode: 'ask',
    queue: true,
  });
  await until(runs, () => runs.get(id).review === 'pending');
  return { id, branch: branch!, path: join(worktrees, id) };
}

function change(path: string, text = 'new level') {
  writeFileSync(join(path, 'level.txt'), text);
  git(path, 'add', '.');
  git(path, 'commit', '-qm', 'New level');
}

async function agent(runs: AgentRuns) {
  const server = workspaceServer({
    pages: new PageStore(database.db),
    tasks,
    projects,
    runSearch: { search: () => [], copies: runs.copies },
  });
  const [host, peer] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await server.connect(host);
  await client.connect(peer);
  return client;
}

describe('working copies', () => {
  it('lists size and Git state, and rechecks even a pushed copy for local edits at removal', async () => {
    const runs = service();
    const { id, path, branch } = await queued(runs);
    change(path);
    const list = await runs.copies.list();
    expect(list).toMatchObject({
      days: 0,
      more: false,
      copies: [
        {
          id,
          path,
          branch,
          project: 'Game',
          title: 'Fix the jump',
          state: 'local',
          busy: false,
          problem: null,
          createdAt: runs.get(id).createdAt,
        },
      ],
    });
    expect(list.copies[0]!.bytes).toBeGreaterThan(9);
    git(path, 'push', '-q', 'origin', 'HEAD');
    expect((await runs.copies.list({ id })).copies[0]!.state).toBe('pushed');
    writeFileSync(join(path, 'extra'), 'only here');
    await expect(runs.copies.remove(id, 'clean')).rejects.toThrow('unpushed');
    expect(readFileSync(join(path, 'extra'), 'utf8')).toBe('only here');
    await runs.copies.remove(id, 'local');
    expect(existsSync(path)).toBe(false);
    expect((await runs.copies.list()).copies).toEqual([]);
    expect(runs.get(id).review).toBe('accepted');
    expect((await runs.review(id)).diff).toContain('new level');
    expect(git(folder, 'status', '--porcelain')).toBe('');
    expect(git(folder, 'branch', '--show-current').trim()).toBe('main');
  });

  it('lets MCP list copies and remove only pushed, clean work, even with extra arguments', async () => {
    const runs = service();
    const { id, path, branch } = await queued(runs);
    change(path);
    const client = await agent(runs);
    try {
      const list = await client.callTool({
        name: 'list_working_copies',
        arguments: {},
      });
      expect(JSON.stringify(list.content)).toContain(branch);
      const remove = (args: object) =>
        client.callTool({
          name: 'remove_working_copy',
          arguments: { id, confirm: true, ...args },
        });
      expect((await remove({ confirmLocal: true })).isError).toBe(true);
      git(folder, 'merge', '--ff-only', branch);
      expect((await runs.copies.list()).copies[0]!.state).toBe('merged');
      expect((await remove({})).isError).toBe(true);
      git(path, 'push', '-q', 'origin', 'HEAD');
      writeFileSync(join(path, 'level.txt'), 'changed');
      expect((await remove({})).isError).toBe(true);
      expect(existsSync(path)).toBe(true);
      git(path, 'restore', 'level.txt');
      expect((await remove({})).isError).toBeFalsy();
      expect(existsSync(path)).toBe(false);
    } finally {
      await client.close();
    }
  });

  it('cleans only old merged work and remembers the policy across restarts', async () => {
    const runs = service();
    const merged = await queued(runs);
    change(merged.path);
    git(folder, 'merge', '--ff-only', merged.branch);
    const dirty = await queued(runs, 'Uncommitted');
    writeFileSync(join(dirty.path, 'work'), 'new');
    const local = await queued(runs, 'Unpushed');
    change(local.path, 'Local only');
    const recent = await queued(runs, 'Recent');
    const old = '2000-01-01T00:00:00.000Z';
    database.db.$client
      .prepare('UPDATE agent_runs SET ended_at=? WHERE id<>?')
      .run(old, recent.id);
    runs.copies.setDays(7);
    await until(runs, () => runs.get(merged.id).review === 'accepted');
    await runs.close();
    const again = service();
    expect(again.copies.days()).toBe(7);
    again.copies.setDays(0);
    expect(existsSync(merged.path)).toBe(false);
    expect(existsSync(recent.path)).toBe(true);
    expect(existsSync(local.path)).toBe(true);
    expect(existsSync(dirty.path)).toBe(true);
  });

  it('refuses active copies, including during project deletion', async () => {
    const gate = Promise.withResolvers<void>();
    const runs = create(
      fakeClaude(async function* () {
        await gate.promise;
        yield* [];
      }),
      { worktrees },
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Busy',
      permissionMode: 'ask',
      queue: true,
    });
    await until(runs, () => runs.get(id).status === 'running');
    try {
      expect((await runs.copies.list()).copies[0]!.busy).toBe(true);
      await expect(runs.copies.remove(id, 'local')).rejects.toThrow();
      await expect(runs.copies.removeProject(projectId)).rejects.toThrow(
        'Stop',
      );
    } finally {
      gate.resolve();
    }
    await until(runs, () => runs.get(id).review === 'pending');
    expect(existsSync(join(worktrees, id))).toBe(true);
  });

  it('removes just this project’s copies and leaves its folder and branches alone', async () => {
    const runs = service();
    const first = await queued(runs);
    const second = await queued(runs, 'Fix the level');
    const other = projects.create('Other');
    await runs.copies.removeProject(other.id);
    expect(existsSync(first.path)).toBe(true);
    await runs.copies.removeProject(projectId);
    expect(existsSync(first.path)).toBe(false);
    expect(existsSync(second.path)).toBe(false);
    expect(git(folder, 'branch', '--list')).toContain(first.branch);
    expect(readFileSync(join(folder, 'notes.txt'), 'utf8')).toBe('Start\n');
  });

  it('refuses a stored path pointing at the project, even through a link', async () => {
    const runs = service();
    const { id, path } = await queued(runs);
    const point = database.db.$client.prepare(
      'UPDATE agent_runs SET worktree=? WHERE id=?',
    );
    point.run(folder, id);
    await expect(runs.copies.remove(id, 'local')).rejects.toThrow(
      'own working copy',
    );
    expect((await runs.copies.list()).copies[0]!.problem).toContain(
      'own working copy',
    );
    point.run(path, id);
    git(folder, 'worktree', 'move', path, join(dir, 'moved'));
    symlinkSync(folder, path, 'junction');
    await expect(runs.discard(id)).rejects.toThrow('own working copy');
    expect(readFileSync(join(folder, 'notes.txt'), 'utf8')).toBe('Start\n');
  });

  it('removes the copy of a run that never reached review, and lets its project be deleted', async () => {
    const runs = service();
    const { id, path } = await queued(runs);
    // A failed or interrupted run: a copy, but no work waiting for review.
    database.db.$client
      .prepare("UPDATE agent_runs SET review=NULL, status='failed' WHERE id=?")
      .run(id);
    expect((await runs.copies.list()).copies[0]!.state).toBe('empty');
    await runs.copies.removeProject(projectId);
    expect(existsSync(path)).toBe(false);
    expect(runs.get(id).review).toBeNull();
  });

  it('calls a copy with no commits and no edits empty, never merged', async () => {
    const runs = service();
    const { id, path } = await queued(runs);
    expect((await runs.copies.list()).copies[0]!.state).toBe('empty');
    writeFileSync(join(path, 'draft'), 'x');
    expect((await runs.copies.list()).copies[0]!.state).toBe('local');
    await expect(runs.copies.remove(id, 'clean')).rejects.toThrow('unpushed');
  });

  it('cleans empty copies on its own and announces nothing when it removes nothing', async () => {
    const runs = service();
    const kept = await queued(runs);
    change(kept.path);
    const empty = await queued(runs, 'Nothing');
    database.db.$client
      .prepare('UPDATE agent_runs SET ended_at=?')
      .run('2000-01-01T00:00:00.000Z');
    let changes = 0;
    const stop = runs.onChange(() => (changes += 1));
    runs.copies.setDays(7);
    await until(runs, () => runs.get(empty.id).review === 'accepted');
    stop();
    expect(existsSync(kept.path)).toBe(true);
    // Only the empty copy changed.
    expect(changes).toBeGreaterThan(0);
    // Let the first pass finish before counting.
    await new Promise((resolve) => setTimeout(resolve, 300));
    let again = 0;
    const stopAgain = runs.onChange(() => (again += 1));
    runs.copies.setDays(8);
    await new Promise((resolve) => setTimeout(resolve, 300));
    stopAgain();
    expect(again).toBe(0);
    expect(existsSync(kept.path)).toBe(true);
  });

  it('lists a page of copies quickly', async () => {
    const runs = service();
    const { path } = await queued(runs);
    change(path);
    expect(await typicalMsAsync(() => runs.copies.list())).toBeLessThan(1000);
  });
});
