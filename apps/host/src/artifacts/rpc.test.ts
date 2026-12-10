import type { ArtifactSummary, HostEvent } from '@ariadne/contracts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../db/index.ts';
import { startHost, type RunningHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { createHostToken } from '../token.ts';
import { ArtifactStore } from './store.ts';

const TOKEN = createHostToken();
let host: RunningHost | undefined;
let folder: string | undefined;

afterEach(async () => {
  await host?.close();
  host = undefined;
  if (folder) rmSync(folder, { recursive: true, force: true });
  folder = undefined;
});

/** A host whose workspace holds one artifact the chat made earlier. */
async function hostWithArtifact() {
  folder = mkdtempSync(join(tmpdir(), 'ariadne-artifacts-'));
  const databasePath = join(folder, 'workspace.db');
  const database = openDatabase(databasePath);
  const made = new ArtifactStore(database.db).create({
    title: 'Damage calculator',
    html: '<p>Hit points</p>',
  });
  database.close();
  host = await startHost({ token: TOKEN, databasePath, port: 0 });
  return { id: made.id, url: host.url };
}

const artifactEvents = (events: HostEvent[]) =>
  events.filter((event) => event.event.startsWith('artifacts.'));

describe('artifacts over RPC', () => {
  it('renames and deletes an artifact and tells every client', async () => {
    const { id, url } = await hostWithArtifact();
    const app = await connectClient(url, TOKEN);
    const other = await connectClient(url, TOKEN);

    const renamed = result<ArtifactSummary>(
      await app.call('artifacts.rename', { id, title: ' Damage table ' }),
    );
    expect(renamed).toMatchObject({ id, title: 'Damage table' });
    expect(
      result<ArtifactSummary[]>(await other.call('artifacts.list')),
    ).toEqual([renamed]);

    expect(
      await app.call('artifacts.rename', { id, title: '   ' }),
    ).toMatchObject({ error: { code: 'invalid_params' } });

    expect(result(await app.call('artifacts.delete', { id }))).toEqual({
      deleted: true,
    });
    expect(result(await app.call('artifacts.delete', { id }))).toEqual({
      deleted: false,
    });
    expect(result(await other.call('artifacts.list'))).toEqual([]);
    for (const client of [app, other])
      expect(artifactEvents(client.events)).toEqual([
        {
          type: 'event',
          event: 'artifacts.changed',
          data: { artifact: renamed },
        },
        { type: 'event', event: 'artifacts.deleted', data: { id } },
      ]);
  });
});
