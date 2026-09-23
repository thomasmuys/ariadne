import Database from 'better-sqlite3';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect } from 'vitest';
import { SqliteStore } from '../src/service/infrastructure/sqlite-store.ts';
import { createLocalWorkspaceOperations } from '../src/service/infrastructure/workspace-composition.ts';
import {
  createApplicationService,
  localOwner,
  localOwnerAuthorization,
} from '../src/service/application.ts';
import { sqliteTest } from './fixtures/sqlite.ts';

const frozen = readFileSync(
  resolve('fixtures/primary-sqlite/version-9.sql'),
  'utf8',
);

function snapshot(path: string) {
  const database = new Database(path, { readonly: true, fileMustExist: true });
  try {
    return {
      version: database.pragma('user_version', { simple: true }),
      items: database.prepare('SELECT * FROM content_items ORDER BY id').all(),
      memberships: database
        .prepare(
          'SELECT * FROM membership_heads ORDER BY container_id,member_id',
        )
        .all(),
      history: database
        .prepare('SELECT * FROM container_revisions ORDER BY item_id,revision')
        .all(),
      foreignKeys: database.pragma('foreign_key_check'),
      integrity: database.pragma('integrity_check', { simple: true }),
    };
  } finally {
    database.close();
  }
}

sqliteTest(
  'frozen schema 9 upgrades with retained backup and lifecycle baseline',
  ({ sqlite }) => {
    const raw = sqlite.open();
    raw.exec(frozen);
    raw.close();
    const before = snapshot(sqlite.databasePath);
    expect(before.version).toBe(9);
    const store = new SqliteStore(sqlite.databasePath);
    expect(store.status().schemaVersion).toBe(11);
    const heads = store.read((session) =>
      session.all(
        'SELECT item_id,current_revision,active FROM container_lifecycle_heads ORDER BY item_id',
      ),
    );
    expect(heads.length).toBeGreaterThan(0);
    expect(
      heads.every(
        (head) =>
          typeof head === 'object' &&
          head !== null &&
          'active' in head &&
          head.active === 1,
      ),
    ).toBe(true);
    store.close();
    const after = snapshot(sqlite.databasePath);
    expect(after).toEqual({ ...before, version: 11 });
    const backups = readdirSync(sqlite.root).filter((name) =>
      name.startsWith('pre-upgrade-v9-'),
    );
    expect(backups).toHaveLength(1);
    const backup = backups[0];
    if (!backup) throw new Error('Expected schema 9 backup');
    expect(snapshot(join(sqlite.root, backup, 'ariadne.sqlite'))).toEqual(
      before,
    );
  },
);

sqliteTest(
  'failed schema 10 upgrade preserves the same schema 9 file for retry',
  ({ sqlite }) => {
    const raw = sqlite.open();
    raw.exec(frozen);
    raw.exec(`CREATE TRIGGER reject_lifecycle_upgrade
    BEFORE UPDATE ON ariadne_schema WHEN NEW.version = 10
    BEGIN SELECT RAISE(ABORT, 'injected lifecycle upgrade failure'); END`);
    raw.close();
    const bytes = readFileSync(sqlite.databasePath);
    const before = snapshot(sqlite.databasePath);
    expect(() => new SqliteStore(sqlite.databasePath)).toThrow(
      'injected lifecycle upgrade failure',
    );
    expect(readFileSync(sqlite.databasePath)).toEqual(bytes);
    expect(snapshot(sqlite.databasePath)).toEqual(before);
    const repair = new Database(sqlite.databasePath);
    repair.exec('DROP TRIGGER reject_lifecycle_upgrade');
    repair.close();
    const recovered = new SqliteStore(sqlite.databasePath);
    expect(recovered.status().schemaVersion).toBe(11);
    recovered.close();
    expect(snapshot(sqlite.databasePath)).toEqual({ ...before, version: 11 });
  },
);

sqliteTest(
  'upgraded legacy project exposes its retained lifecycle base on a stale delete',
  ({ sqlite }) => {
    const raw = sqlite.open();
    raw.exec(frozen);
    raw
      .prepare('UPDATE content_items SET payload_json=? WHERE id=?')
      .run(
        JSON.stringify({ description: 'Legacy project' }),
        '196d4838-0e04-4de1-9811-42e96b5107e8',
      );
    raw.close();
    const store = new SqliteStore(sqlite.databasePath);
    try {
      const app = createApplicationService(
        localOwner,
        localOwnerAuthorization,
        createLocalWorkspaceOperations(
          store,
          localOwner,
          localOwnerAuthorization,
        ),
      );
      const id = '196d4838-0e04-4de1-9811-42e96b5107e8';
      const base = app.containers?.read(id);
      if (base?.status !== 'ready')
        throw new Error('Legacy project unavailable');
      const deleted = app.containers?.execute({
        kind: 'delete',
        itemId: id,
        expectedRevision: 1,
        idempotencyKey: 'legacy-delete',
      });
      expect(deleted?.status).toBe('saved');
      expect(
        app.containers?.execute({
          kind: 'delete',
          itemId: id,
          expectedRevision: 1,
          idempotencyKey: 'legacy-stale',
        }),
      ).toEqual({
        status: 'conflict',
        base: { container: base.container, active: true },
        current: {
          container: { ...base.container, revision: 2 },
          active: false,
        },
        currentRevision: 2,
      });
    } finally {
      store.close();
    }
  },
);
