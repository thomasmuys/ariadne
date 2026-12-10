import type { ConnectionSetup } from '@ariadne/contracts';
import Database from 'better-sqlite3';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHost, type RunningHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { createHostToken } from '../token.ts';

const TOKEN = createHostToken();
let dir: string;
let host: RunningHost | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-connections-'));
});

afterEach(async () => {
  await host?.close();
  host = undefined;
  rmSync(dir, { recursive: true, force: true });
});

async function start() {
  host = await startHost({
    token: TOKEN,
    databasePath: join(dir, 'workspace.db'),
    port: 0,
  });
  return {
    app: await connectClient(host.url, TOKEN),
    other: await connectClient(host.url, TOKEN),
  };
}

describe('added connections', () => {
  it('makes a sign-in folder only the user can read, and tells other clients', async () => {
    const { app, other } = await start();
    const setup = result<ConnectionSetup>(
      await app.call('connections.add', { harness: 'claude', name: ' Work ' }),
    );
    const [work] = setup.added;
    expect(work).toMatchObject({
      harness: 'claude',
      name: 'Work',
      folder: join(dir, 'connections', work!.id),
      own: true,
    });
    expect(work!.id).toMatch(/^claude-[a-z0-9]{8}$/);
    expect(statSync(work!.folder).isDirectory()).toBe(true);
    if (process.platform !== 'win32')
      expect(statSync(work!.folder).mode & 0o777).toBe(0o700);
    expect(other.events.at(-1)).toEqual({
      type: 'event',
      event: 'connections.changed',
      data: setup,
    });
    // Its status row comes after the tools' own.
    const rows = result<{ id: string }[]>(await app.call('connections.status'));
    expect(rows.map((row) => row.id).slice(5)).toEqual([work!.id]);
  });

  it('uses a folder the user points at, and never deletes it', async () => {
    const { app } = await start();
    const existing = join(dir, '.codex-work');
    mkdirSync(existing);
    const { added } = result<ConnectionSetup>(
      await app.call('connections.add', {
        harness: 'codex',
        name: 'Work',
        folder: existing,
      }),
    );
    expect(added[0]).toMatchObject({ folder: existing, own: false });
    // The same folder twice would sign both in as one.
    expect(
      await app.call('connections.add', {
        harness: 'codex',
        name: 'Again',
        folder: existing,
      }),
    ).toMatchObject({
      error: { message: expect.stringContaining('already') as unknown },
    });

    const removed = result<ConnectionSetup>(
      await app.call('connections.remove', { id: added[0]!.id }),
    );
    expect(removed.added).toEqual([]);
    expect(existsSync(existing)).toBe(true);
  });

  it('refuses a folder that is not there, or not a full path', async () => {
    const { app } = await start();
    for (const folder of [join(dir, 'missing'), 'relative/folder'])
      expect(
        await app.call('connections.add', {
          harness: 'gemini',
          name: 'Work',
          folder,
        }),
      ).toMatchObject({ error: { code: 'bad_request' } });
    expect(
      await app.call('connections.add', {
        harness: 'antigravity',
        name: 'Work',
      }),
    ).toMatchObject({ error: { code: 'invalid_params' } });
    expect(
      await app.call('connections.add', { harness: 'claude', name: '  ' }),
    ).toMatchObject({ error: { code: 'invalid_params' } });
  });

  it('renames one, but never to no name', async () => {
    const { app } = await start();
    const { added } = result<ConnectionSetup>(
      await app.call('connections.add', { harness: 'gemini', name: 'Work' }),
    );
    const id = added[0]!.id;
    expect(
      result<ConnectionSetup>(
        await app.call('connections.rename', { id, name: 'Client' }),
      ).added[0]?.name,
    ).toBe('Client');
    expect(
      await app.call('connections.rename', { id, name: '' }),
    ).toMatchObject({ error: { code: 'bad_request' } });
  });

  it('deletes a folder it made, but not while a run works on it', async () => {
    const { app } = await start();
    const { added } = result<ConnectionSetup>(
      await app.call('connections.add', { harness: 'gemini', name: 'Work' }),
    );
    const { id, folder } = added[0]!;
    const sqlite = new Database(join(dir, 'workspace.db'));
    try {
      sqlite
        .prepare(
          `INSERT INTO agent_runs (id, folder, title, harness, connection, permission_mode, status, created_at, updated_at)
           VALUES ('00000000-0000-4000-8000-000000000001', '/work', 'Run', 'gemini', ?, 'ask', 'waiting', 'now', 'now')`,
        )
        .run(id);
      expect(await app.call('connections.remove', { id })).toMatchObject({
        error: {
          message: expect.stringContaining('A run is working') as unknown,
        },
      });
      expect(existsSync(folder)).toBe(true);

      sqlite.prepare(`UPDATE agent_runs SET status = 'done'`).run();
      result(await app.call('connections.remove', { id }));
      expect(existsSync(folder)).toBe(false);
    } finally {
      sqlite.close();
    }
  });

  it('keeps no column that could hold a token', async () => {
    await start();
    const sqlite = new Database(join(dir, 'workspace.db'), { readonly: true });
    try {
      const columns = sqlite
        .prepare(`SELECT name FROM pragma_table_info('ai_connections')`)
        .all() as { name: string }[];
      expect(columns.map((column) => column.name).sort()).toEqual([
        'created_at',
        'folder',
        'harness',
        'id',
        'name',
      ]);
      for (const { name } of columns)
        expect(name).not.toMatch(/token|secret|key|password|credential|auth/i);
    } finally {
      sqlite.close();
    }
  });
});
