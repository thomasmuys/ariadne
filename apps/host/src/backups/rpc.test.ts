import type { BackupStatus, Page } from '@ariadne/contracts';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startHost, type RunningHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { createHostToken } from '../token.ts';

let dir: string;
let host: RunningHost | undefined;
const token = createHostToken();

beforeEach(() => {
  // The host logs where a restore kept the old data.
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  dir = mkdtempSync(join(tmpdir(), 'ariadne-restore-'));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await host?.close();
  host = undefined;
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function start(onRestart: () => void = () => undefined) {
  host = await startHost({
    databasePath: join(dir, 'data', 'workspace.sqlite'),
    token,
    port: 0,
    onRestart,
  });
  const client = await connectClient(host.url, token);
  return client;
}

it('restores a backup after a restart, keeping the current data aside', async () => {
  const folder = join(dir, 'nas');
  mkdirSync(folder);
  let client = await start();
  const page = result<Page>(
    await client.call('pages.create', { title: 'Recipes' }),
  );
  await client.call('backups.setFolder', { folder });
  const status = result<BackupStatus>(await client.call('backups.run'));
  expect(status.backups).toHaveLength(1);
  expect(client.events.some((e) => e.event === 'backups.changed')).toBe(true);

  await client.call('pages.delete', { id: page.id });
  await client.call('pages.deleteForever', { id: page.id });

  let restarted!: () => void;
  const restart = new Promise<void>((resolve) => (restarted = resolve));
  await host?.close();
  client = await start(() => restarted());
  const answer = await client.call('backups.restore', {
    name: status.backups[0]?.name,
  });
  expect(result(answer)).toEqual({
    setAside: join(dir, 'data', 'before-restore'),
  });
  await restart;
  client.socket.close();
  await host?.close();

  client = await start();
  const titles = result<Page[]>(await client.call('pages.list')).map(
    (p) => p.title,
  );
  expect(titles).toContain('Recipes');
  const kept = readdirSync(join(dir, 'data', 'before-restore'));
  expect(kept.filter((name) => name.endsWith('.sqlite'))).toHaveLength(1);
  client.socket.close();
});

it('refuses a name that is not a backup in the folder', async () => {
  const client = await start();
  const answer = await client.call('backups.restore', {
    name: '../workspace.sqlite',
  });
  expect(answer).toMatchObject({ error: { code: 'invalid_params' } });
  client.socket.close();
});
