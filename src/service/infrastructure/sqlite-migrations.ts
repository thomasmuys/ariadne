import Database from 'better-sqlite3';
import { closeSync, fsyncSync, mkdtempSync, openSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  decodeContentRecord,
  documentFromPlainText,
  parseNoteDocument,
} from '../modules/content/index.ts';

const applicationId = 0x41524941;
export const sqliteSchemaVersion = 6;
export const oldestSupportedSqliteSchemaVersion = 1;

// Append migrations; never edit a released step. These statements are trusted
// application infrastructure, not a SQL capability exposed to callers.
const migrations = [
  {
    version: 2,
    name: 'record-schema-migrations',
    statements: [
      `CREATE TABLE ariadne_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL
      ) STRICT`,
    ],
  },
  {
    version: 3,
    name: 'stable-typed-content',
    statements: [
      `CREATE TABLE content_items (
        id TEXT PRIMARY KEY NOT NULL CHECK (
          length(id) = 36 AND substr(id, 9, 1) = '-' AND
          substr(id, 14, 1) = '-' AND substr(id, 19, 1) = '-' AND
          substr(id, 24, 1) = '-' AND substr(id, 15, 1) = '4' AND
          substr(id, 20, 1) IN ('8', '9', 'a', 'b') AND
          length(replace(id, '-', '')) = 32 AND
          replace(id, '-', '') NOT GLOB '*[^0-9a-f]*'
        ),
        title TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL CHECK (updated_at >= created_at),
        type TEXT NOT NULL CHECK (length(type) > 0),
        payload_version INTEGER NOT NULL CHECK (payload_version >= 1),
        payload_json TEXT NOT NULL CHECK (
          json_valid(payload_json) AND json_type(payload_json) = 'object'
        )
      ) STRICT`,
      `CREATE TRIGGER content_identity_is_immutable
        BEFORE UPDATE OF id ON content_items WHEN NEW.id <> OLD.id
        BEGIN SELECT RAISE(ABORT, 'Content item identity is immutable'); END`,
    ],
  },
  {
    version: 4,
    name: 'versioned-editor-documents',
    statements: [],
  },
  {
    version: 5,
    name: 'durable-note-revisions',
    statements: [
      `CREATE TABLE note_heads (
        item_id TEXT PRIMARY KEY REFERENCES content_items(id),
        current_revision INTEGER NOT NULL CHECK (current_revision >= 1)
      ) STRICT`,
      `CREATE TABLE note_change_sets (
        id TEXT PRIMARY KEY,
        item_id TEXT NOT NULL REFERENCES content_items(id),
        actor TEXT NOT NULL,
        occurred_at TEXT NOT NULL,
        base_revision INTEGER NOT NULL CHECK (base_revision >= 0),
        accepted_revision INTEGER NOT NULL CHECK (accepted_revision = base_revision + 1),
        UNIQUE (item_id, accepted_revision)
      ) STRICT`,
      `CREATE TABLE note_revisions (
        item_id TEXT NOT NULL REFERENCES content_items(id),
        revision INTEGER NOT NULL CHECK (revision >= 1),
        title TEXT NOT NULL,
        payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
        actor TEXT NOT NULL,
        created_at TEXT NOT NULL,
        change_set_id TEXT NOT NULL UNIQUE REFERENCES note_change_sets(id),
        PRIMARY KEY (item_id, revision)
      ) STRICT`,
      `CREATE TABLE note_receipts (
        actor TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        result_json TEXT NOT NULL CHECK (json_valid(result_json)),
        PRIMARY KEY (actor, idempotency_key)
      ) STRICT`,
      `CREATE TABLE note_outbox (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        item_id TEXT NOT NULL REFERENCES content_items(id),
        revision INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (item_id, revision) REFERENCES note_revisions(item_id, revision)
      ) STRICT`,
    ],
  },
  {
    version: 6,
    name: 'relational-relationships',
    statements: [
      `CREATE TABLE item_links (
        source_id TEXT NOT NULL REFERENCES content_items(id),
        target_id TEXT NOT NULL REFERENCES content_items(id),
        PRIMARY KEY (source_id, target_id)
      ) STRICT`,
      `CREATE INDEX item_links_reverse ON item_links(target_id, source_id)`,
      `CREATE TABLE item_memberships (
        container_id TEXT NOT NULL REFERENCES content_items(id),
        member_id TEXT NOT NULL REFERENCES content_items(id),
        CHECK (container_id <> member_id),
        PRIMARY KEY (container_id, member_id)
      ) STRICT`,
      `CREATE INDEX item_memberships_reverse ON item_memberships(member_id, container_id)`,
      `CREATE TRIGGER membership_container_insert
        BEFORE INSERT ON item_memberships
        WHEN NOT EXISTS (
          SELECT 1 FROM content_items
          WHERE id = NEW.container_id AND type IN ('project', 'collection')
        )
        BEGIN SELECT RAISE(ABORT, 'Membership requires a project or collection'); END`,
      `CREATE TRIGGER membership_container_update
        BEFORE UPDATE OF container_id ON item_memberships
        WHEN NOT EXISTS (
          SELECT 1 FROM content_items
          WHERE id = NEW.container_id AND type IN ('project', 'collection')
        )
        BEGIN SELECT RAISE(ABORT, 'Membership requires a project or collection'); END`,
      `CREATE TRIGGER membership_container_type_guard
        BEFORE UPDATE OF type ON content_items
        WHEN NEW.type NOT IN ('project', 'collection') AND
          EXISTS (SELECT 1 FROM item_memberships WHERE container_id = OLD.id)
        BEGIN SELECT RAISE(ABORT, 'Container has memberships'); END`,
    ],
  },
] as const;

function baselineNotes(database: Database.Database): void {
  const rows = database
    .prepare(
      "SELECT id, title, created_at, updated_at, type, payload_version, payload_json FROM content_items WHERE type = 'note'",
    )
    .all() as {
    id: string;
    title: string;
    created_at: string;
    updated_at: string;
    type: string;
    payload_version: number;
    payload_json: string;
  }[];
  const head = database.prepare('INSERT INTO note_heads VALUES (?, 1)');
  const change = database.prepare(
    'INSERT INTO note_change_sets VALUES (?, ?, ?, ?, 0, 1)',
  );
  const revision = database.prepare(
    'INSERT INTO note_revisions VALUES (?, 1, ?, ?, ?, ?, ?)',
  );
  for (const row of rows) {
    const decoded = decodeContentRecord({
      id: row.id,
      title: row.title,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      type: row.type,
      payloadVersion: row.payload_version,
      payloadJson: row.payload_json,
    });
    if (decoded.status !== 'ready' || decoded.item.type !== 'note') continue;
    try {
      parseNoteDocument(decoded.item.payload.editor);
    } catch {
      continue;
    }
    const changeId = `baseline:${row.id}`;
    head.run(row.id);
    change.run(changeId, row.id, 'system:migration', row.updated_at);
    revision.run(
      row.id,
      row.title,
      row.payload_json,
      'system:migration',
      row.updated_at,
      changeId,
    );
  }
}

function migrateNotes(database: Database.Database): void {
  const rows = database
    .prepare(
      "SELECT id, payload_json FROM content_items WHERE type = 'note' AND payload_version = 1",
    )
    .all() as { id: string; payload_json: string }[];
  const update = database.prepare(
    'UPDATE content_items SET payload_version = 2, payload_json = ? WHERE id = ? AND payload_version = 1',
  );
  for (const row of rows) {
    const value: unknown = JSON.parse(row.payload_json);
    if (
      typeof value !== 'object' ||
      value === null ||
      Array.isArray(value) ||
      Object.keys(value).length !== 1 ||
      !Object.hasOwn(value, 'text') ||
      typeof (value as { text?: unknown }).text !== 'string'
    )
      throw new Error(`Cannot migrate invalid version 1 note ${row.id}`);
    const text = (value as { text: string }).text;
    update.run(JSON.stringify({ editor: documentFromPlainText(text) }), row.id);
  }
}

function versionOf(database: Database.Database): number {
  const version = database.pragma('user_version', { simple: true });
  const owner = database.pragma('application_id', { simple: true });
  const objects = database
    .prepare(
      "SELECT name FROM sqlite_schema WHERE substr(lower(name), 1, 7) <> 'sqlite_'",
    )
    .all();
  if (version === 0 && owner === 0 && objects.length === 0) return 0;
  if (
    owner !== applicationId ||
    typeof version !== 'number' ||
    !Number.isInteger(version) ||
    version < oldestSupportedSqliteSchemaVersion ||
    version > sqliteSchemaVersion
  )
    throw new Error(
      'The database format is not supported; use a compatible application version',
    );
  const rows = database
    .prepare('SELECT singleton, version FROM ariadne_schema')
    .all();
  const row: unknown = rows[0];
  if (
    rows.length !== 1 ||
    typeof row !== 'object' ||
    row === null ||
    !('singleton' in row) ||
    row.singleton !== 1 ||
    !('version' in row) ||
    row.version !== version
  )
    throw new Error('The database schema metadata is invalid');
  if (version >= 2) {
    const history = database
      .prepare('SELECT version, name FROM ariadne_migrations ORDER BY version')
      .all();
    const expected = migrations
      .filter((migration) => migration.version <= version)
      .map(({ version, name }) => ({ version, name }));
    if (JSON.stringify(history) !== JSON.stringify(expected))
      throw new Error('The database migration history is invalid');
  }
  return version;
}

/** Holds a write reservation on the source while a second connection creates
 * a consistent SQLite snapshot. No writer can commit between backup and upgrade. */
function backup(databasePath: string, version: number): void {
  const directory = mkdtempSync(
    join(dirname(databasePath), `pre-upgrade-v${String(version)}-`),
  );
  const target = join(directory, 'ariadne.sqlite');
  const reader = new Database(databasePath, {
    readonly: true,
    fileMustExist: true,
    timeout: 0,
  });
  try {
    reader.prepare('VACUUM INTO ?').run(target);
  } finally {
    reader.close();
  }
  const snapshot = new Database(target, {
    readonly: true,
    fileMustExist: true,
  });
  try {
    if (
      versionOf(snapshot) !== version ||
      snapshot.pragma('integrity_check', { simple: true }) !== 'ok'
    )
      throw new Error('Pre-upgrade backup verification failed');
  } finally {
    snapshot.close();
  }
  // Do not begin schema writes until the verified snapshot has reached storage.
  const file = openSync(target, 'r+');
  try {
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
}

export function prepareSqliteSchema(
  database: Database.Database,
  databasePath: string,
): void {
  // Reject unsupported/invalid existing files before taking a write reservation.
  versionOf(database);
  database
    .transaction(() => {
      let version = versionOf(database);
      if (version === sqliteSchemaVersion) return;
      if (version > 0) backup(databasePath, version);
      else {
        database.exec(`
        CREATE TABLE ariadne_schema (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          version INTEGER NOT NULL CHECK (version >= 1)
        ) STRICT;
        INSERT INTO ariadne_schema VALUES (1, 1);
        PRAGMA application_id = ${String(applicationId)};
        PRAGMA user_version = 1;
      `);
        version = 1;
      }
      for (const migration of migrations) {
        if (migration.version <= version) continue;
        if (migration.version !== version + 1)
          throw new Error('Database migration sequence has a gap');
        for (const statement of migration.statements)
          database.prepare(statement).run();
        if (migration.version === 4) migrateNotes(database);
        if (migration.version === 5) baselineNotes(database);
        database
          .prepare('INSERT INTO ariadne_migrations VALUES (?, ?)')
          .run(migration.version, migration.name);
        database
          .prepare('UPDATE ariadne_schema SET version = ? WHERE singleton = 1')
          .run(migration.version);
        database.pragma(`user_version = ${String(migration.version)}`);
        version = migration.version;
      }
      if (versionOf(database) !== sqliteSchemaVersion)
        throw new Error('Database upgrade is incomplete');
    })
    .immediate();
}
