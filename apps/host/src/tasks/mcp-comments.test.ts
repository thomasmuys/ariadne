import type { TaskActor } from '@ariadne/contracts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { workspaceServer } from '../mcp.ts';
import { PageStore } from '../pages.ts';
import { TaskStore } from './store.ts';

let database: OpenedDatabase;
let pages: PageStore;
let tasks: TaskStore;
const clients: Client[] = [];

const RUN: TaskActor = {
  kind: 'agent',
  name: 'Claude Code',
  runId: '11111111-1111-4111-8111-111111111111',
};
const OTHER_RUN: TaskActor = {
  kind: 'agent',
  name: 'Codex',
  runId: '22222222-2222-4222-8222-222222222222',
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-11T09:00:00Z'));
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  tasks = new TaskStore(database.db);
});
afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
  database.close();
  vi.useRealTimers();
});

/** An agent's tools, as the run named `actor` gets them. */
async function agent(actor: TaskActor) {
  const server = workspaceServer({ pages, tasks, actor });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await server.connect(serverSide);
  await client.connect(clientSide);
  clients.push(client);
  return async (name: string, args: Record<string, unknown>) => {
    const result = (await client.callTool({ name, arguments: args })) as {
      content: { text: string }[];
      isError?: boolean;
    };
    return { text: result.content[0]?.text ?? '', failed: !!result.isError };
  };
}

const commentId = (said: string) =>
  /comment id: ([0-9a-f-]{36})/.exec(said)?.[1] ?? '';

describe('task comment tools', () => {
  it('comments on a task under the agent’s name, with links and mentions', async () => {
    const call = await agent(RUN);
    const bug = tasks.create('Fix the jump');
    const other = tasks.create('Ladder physics');
    const added = await call('add_task_comment', {
      task: 'T-1',
      body: `Same cause as [T-2 Ladder physics](ariadne:task/${other.id}).\n\n- **gravity** is doubled`,
    });
    expect(added.text).toMatch(
      /^Commented on T-1 “Fix the jump” \(comment id: [0-9a-f-]{36}\)\.$/,
    );
    const [entry] = tasks.activity.list(bug.id).entries;
    expect(entry).toMatchObject({ kind: 'commented', actor: RUN });

    tasks.rename(other.id, 'Ladder and rope physics');
    const read = await call('read_task_activity', { task: 'T-1' });
    expect(read.text).toBe(
      [
        'Activity of T-1 “Fix the jump”, newest first ("You" is the user):',
        `- #3 2026-12-11T09:00:00.000Z: Claude Code commented. (run ${RUN.runId}) (comment id: ${commentId(added.text)})`,
        `  > Same cause as [T-2 Ladder and rope physics](ariadne:task/${other.id}).`,
        '  > ',
        '  > - **gravity** is doubled',
        '- #1 2026-12-11T09:00:00.000Z: You created the task.',
      ].join('\n'),
    );
  });

  it('lets an agent edit and delete only its own comments', async () => {
    const call = await agent(RUN);
    const other = await agent(OTHER_RUN);
    const task = tasks.create('Fix the jump');
    const id = commentId(
      (await call('add_task_comment', { task: 'T-1', body: 'First go' })).text,
    );
    expect(
      await other('edit_task_comment', { comment: id, body: 'Mine now' }),
    ).toEqual({
      text: 'Only whoever wrote a comment can change it',
      failed: true,
    });
    expect(
      (await call('edit_task_comment', { comment: id, body: 'Second go' }))
        .text,
    ).toBe('Edited your comment on T-1 “Fix the jump”.');
    expect((await call('read_task_activity', { task: 'T-1' })).text).toContain(
      `(comment id: ${id}, edited 2026-12-11T09:00:00.000Z)\n  > Second go`,
    );

    expect((await other('delete_task_comment', { comment: id })).failed).toBe(
      true,
    );
    expect((await call('delete_task_comment', { comment: id })).text).toBe(
      'Deleted your comment on T-1 “Fix the jump”.',
    );
    expect((await call('read_task_activity', { task: 'T-1' })).text).toContain(
      `Claude Code wrote a comment, since deleted. (run ${RUN.runId}) (comment id: ${id}, edited 2026-12-11T09:00:00.000Z)\n- #1`,
    );
    expect(tasks.activity.list(task.id).entries[0]?.comment?.state).toBe('');
  });

  it('says what is wrong with a comment it cannot add', async () => {
    const call = await agent(RUN);
    tasks.create('Fix the jump');
    expect(await call('add_task_comment', { task: 'T-7', body: 'Hi' })).toEqual(
      { text: 'No task T-7', failed: true },
    );
    expect(
      (
        await call('edit_task_comment', {
          comment: crypto.randomUUID(),
          body: 'Hi',
        })
      ).text,
    ).toBe('Comment not found');
  });
});
