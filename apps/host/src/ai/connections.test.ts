import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../db/index.ts';
import { agentRuns, workspaceMeta } from '../db/schema.ts';
import { startHost, type RunningHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { createHostToken } from '../token.ts';
import {
  ConnectionNameStore,
  refuseIfInUse,
  SignedInWatch,
} from './connections.ts';

const TOKEN = createHostToken();
let host: RunningHost | undefined;

afterEach(async () => {
  await host?.close();
  host = undefined;
});

describe('connection names', () => {
  it('names a connection, tells other clients, and puts the default back', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const app = await connectClient(host.url, TOKEN);
    const other = await connectClient(host.url, TOKEN);
    expect(result(await app.call('connections.list'))).toEqual({
      names: {},
      added: [],
    });

    expect(
      result(
        await app.call('connections.rename', {
          id: 'claude',
          name: '  Work\n Claude ',
        }),
      ),
    ).toEqual({ names: { claude: 'Work Claude' }, added: [] });
    await app.call('connections.rename', { id: 'local', name: 'Ollama' });
    expect(result(await other.call('connections.list'))).toEqual({
      names: { claude: 'Work Claude', local: 'Ollama' },
      added: [],
    });
    // Only the other client hears of it; the one that renamed has the answer.
    expect(other.events.at(-1)).toEqual({
      type: 'event',
      event: 'connections.changed',
      data: { names: { claude: 'Work Claude', local: 'Ollama' }, added: [] },
    });
    expect(app.events.filter((e) => e.event === 'connections.changed')).toEqual(
      [],
    );

    expect(
      result(await app.call('connections.rename', { id: 'claude', name: ' ' })),
    ).toEqual({ names: { local: 'Ollama' }, added: [] });
  });

  it('refuses a connection it does not know and a name too long', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const app = await connectClient(host.url, TOKEN);
    expect(
      await app.call('connections.rename', { id: 'openai', name: 'Work' }),
    ).toMatchObject({ error: { code: 'invalid_params' } });
    expect(
      await app.call('connections.rename', {
        id: 'codex',
        name: 'x'.repeat(61),
      }),
    ).toMatchObject({ error: { code: 'invalid_params' } });
  });

  it('reads an unreadable stored copy as no names', () => {
    const database = openDatabase(':memory:');
    try {
      database.db
        .insert(workspaceMeta)
        .values({ key: 'connections.names', value: '{"claude": 4' })
        .run();
      const store = new ConnectionNameStore(database.db);
      expect(store.names()).toEqual({});
      expect(store.rename('codex', 'Plus')).toEqual({ codex: 'Plus' });
    } finally {
      database.close();
    }
  });

  it('keeps names of connections it does not know, and skips them', () => {
    const database = openDatabase(':memory:');
    try {
      database.db
        .insert(workspaceMeta)
        .values({
          key: 'connections.names',
          value: JSON.stringify({
            claude: 'Work',
            cursor: 'Cursor',
            codex: 4,
          }),
        })
        .run();
      const store = new ConnectionNameStore(database.db);
      expect(store.names()).toEqual({ claude: 'Work' });
      expect(store.rename('local', 'Ollama')).toEqual({
        claude: 'Work',
        local: 'Ollama',
      });
      // A newer build's name is still there for it.
      const stored = database.db.select().from(workspaceMeta).all();
      expect(
        JSON.parse(stored.find((r) => r.key === 'connections.names')!.value),
      ).toMatchObject({ cursor: 'Cursor' });
    } finally {
      database.close();
    }
  });

  it('reports every connection, and tests one over RPC', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const app = await connectClient(host.url, TOKEN);
    // What each tool says depends on this computer; the shape does not.
    const rows = result<{ id: string }[]>(await app.call('connections.status'));
    expect(rows.map((row) => row.id)).toEqual([
      'claude',
      'codex',
      'gemini',
      'antigravity',
      'copilot',
      'local',
    ]);
    expect(await app.call('connections.test', { id: 'openai' })).toMatchObject({
      error: { code: 'invalid_params' },
    });
  });

  it('refuses to sign out or remove a connection a run is working on', () => {
    const database = openDatabase(':memory:');
    try {
      const now = new Date().toISOString();
      const run = (
        id: string,
        fields: Partial<typeof agentRuns.$inferInsert>,
      ) =>
        database.db
          .insert(agentRuns)
          .values({
            id,
            folder: '/tmp',
            title: 'Run',
            permissionMode: 'ask',
            status: 'running',
            createdAt: now,
            updatedAt: now,
            ...fields,
          })
          .run();
      run('00000000-0000-4000-8000-000000000001', { harness: 'claude' });
      run('00000000-0000-4000-8000-000000000002', {
        harness: 'claude',
        connection: 'claude-0a1b2c3d',
        status: 'done',
      });
      run('00000000-0000-4000-8000-000000000003', {
        harness: 'codex',
        connection: 'codex-0a1b2c3d',
        status: 'queued',
      });
      // A run on the default connection names none.
      expect(() => refuseIfInUse(database.db, 'claude', 'Sign out')).toThrow(
        'A run is working on this connection. Sign out once it ends.',
      );
      expect(() =>
        refuseIfInUse(database.db, 'claude-0a1b2c3d', 'Sign out'),
      ).not.toThrow();
      expect(() =>
        refuseIfInUse(database.db, 'codex', 'Sign out'),
      ).not.toThrow();
      expect(() =>
        refuseIfInUse(database.db, 'codex-0a1b2c3d', 'Remove it'),
      ).toThrow('Remove it once it ends.');
    } finally {
      database.close();
    }
  });
});

describe('SignedInWatch', () => {
  const status = (id: 'claude' | 'copilot', signedIn: boolean | null) => ({
    id,
    found: null,
    version: null,
    signedIn,
    account: null,
    problem: null,
    fixes: [],
  });

  it('tells of a connection whose sign-in changed since the last look, not the first look', () => {
    const changed: string[] = [];
    const watch = new SignedInWatch((id) => changed.push(id));
    watch.saw([status('claude', false), status('copilot', null)]);
    expect(changed).toEqual([]);
    watch.saw([status('claude', true), status('copilot', null)]);
    expect(changed).toEqual(['claude']);
    watch.saw([status('claude', true), status('copilot', true)]);
    expect(changed).toEqual(['claude', 'copilot']);
  });
});
