import { MAX_SAVED_PROMPTS } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { startHost, type RunningHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { createHostToken } from '../token.ts';

const TOKEN = createHostToken();
let host: RunningHost | undefined;

afterEach(async () => {
  await host?.close();
  host = undefined;
});

const MISSING = '6f1c2a52-8a43-4f3e-9d8e-0d7b0a7c4f11';

describe('saved prompts over RPC', () => {
  it('saves, renames and deletes prompts, and tells every client', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const app = await connectClient(host.url, TOKEN);
    const other = await connectClient(host.url, TOKEN);
    const game = result<{ id: string }>(
      await app.call('projects.create', { name: 'Game' }),
    );

    const tests = result<{ id: string }>(
      await app.call('prompts.create', {
        name: '  Fix   the failing tests ',
        prompt: '  Run the tests and fix what fails.\n',
        projectId: game.id,
      }),
    );
    // Prompts for every project keep names of their own.
    await app.call('prompts.create', {
      name: 'fix the failing tests',
      prompt: 'Fix the failing tests everywhere.',
      projectId: null,
    });
    expect(
      await app.call('prompts.create', {
        name: 'FIX THE FAILING TESTS',
        prompt: 'Again',
        projectId: game.id,
      }),
    ).toMatchObject({
      error: {
        code: 'bad_request',
        message: 'There is already a prompt named FIX THE FAILING TESTS.',
      },
    });
    const changelog = result<{ id: string }>(
      await app.call('prompts.create', {
        name: 'Write the changelog',
        prompt: 'Write the changelog for this week.',
        projectId: game.id,
      }),
    );

    expect(
      await app.call('prompts.rename', {
        id: changelog.id,
        name: 'Fix the failing tests',
      }),
    ).toMatchObject({ error: { code: 'bad_request' } });
    expect(
      await app.call('prompts.rename', { id: changelog.id, name: 'Changelog' }),
    ).toMatchObject({ result: { id: changelog.id, name: 'Changelog' } });

    // By name, ignoring case.
    expect(result(await other.call('prompts.list'))).toEqual([
      {
        id: changelog.id,
        name: 'Changelog',
        prompt: 'Write the changelog for this week.',
        projectId: game.id,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      },
      {
        id: tests.id,
        name: 'Fix the failing tests',
        prompt: 'Run the tests and fix what fails.',
        projectId: game.id,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      },
      expect.objectContaining({
        name: 'fix the failing tests',
        projectId: null,
      }),
    ]);

    expect(await app.call('prompts.delete', { id: tests.id })).toMatchObject({
      result: null,
    });
    expect(await app.call('prompts.delete', { id: tests.id })).toMatchObject({
      error: { message: 'That prompt no longer exists' },
    });
    // Three saves, one rename and one delete; refused calls change nothing.
    for (const client of [app, other])
      expect(
        client.events.filter((event) => event.event === 'prompts.changed'),
      ).toHaveLength(5);

    // Deleting the project takes its prompts along.
    await app.call('projects.delete', { id: game.id });
    expect(result(await app.call('prompts.list'))).toMatchObject([
      { projectId: null },
    ]);
    app.socket.close();
    other.socket.close();
  });

  it('refuses empty names and prompts, unknown projects and too many', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const app = await connectClient(host.url, TOKEN);
    expect(
      await app.call('prompts.create', {
        name: '   ',
        prompt: 'Something',
        projectId: null,
      }),
    ).toMatchObject({ error: { code: 'invalid_params' } });
    expect(
      await app.call('prompts.create', {
        name: 'Empty',
        prompt: ' \n ',
        projectId: null,
      }),
    ).toMatchObject({ error: { code: 'invalid_params' } });
    expect(
      await app.call('prompts.create', {
        name: 'x'.repeat(81),
        prompt: 'Something',
        projectId: null,
      }),
    ).toMatchObject({ error: { code: 'invalid_params' } });
    expect(
      await app.call('prompts.create', {
        name: 'Lost',
        prompt: 'Something',
        projectId: MISSING,
      }),
    ).toMatchObject({ error: { message: 'Project not found' } });
    for (let n = 0; n < MAX_SAVED_PROMPTS; n++) {
      await app.call('prompts.create', {
        name: `Prompt ${n}`,
        prompt: 'Something',
        projectId: null,
      });
    }
    expect(
      await app.call('prompts.create', {
        name: 'One too many',
        prompt: 'Something',
        projectId: null,
      }),
    ).toMatchObject({
      error: {
        message: `Ariadne keeps at most ${MAX_SAVED_PROMPTS} prompts. Delete one first.`,
      },
    });
    app.socket.close();
  });
});
