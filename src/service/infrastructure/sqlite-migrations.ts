import Database from 'better-sqlite3';
import { closeSync, fsyncSync, mkdtempSync, openSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  decodeContentRecord,
  documentFromPlainText,
  parseNoteDocument,
} from '../modules/content/index.ts';

const applicationId = 0x41524941;
export const sqliteSchemaVersion = 12;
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
  {
    version: 7,
    name: 'immutable-resource-originals',
    statements: [
      `CREATE TABLE resource_objects (
        hash TEXT PRIMARY KEY NOT NULL CHECK (
          length(hash) = 64 AND hash NOT GLOB '*[^0-9a-f]*'
        ),
        byte_length INTEGER NOT NULL CHECK (byte_length >= 0),
        created_at TEXT NOT NULL,
        UNIQUE (hash, byte_length)
      ) STRICT`,
      `CREATE TRIGGER resource_object_metadata_is_immutable
        BEFORE UPDATE ON resource_objects
        BEGIN SELECT RAISE(ABORT, 'Resource object metadata is immutable'); END`,
      `CREATE TABLE resources (
        id TEXT PRIMARY KEY NOT NULL CHECK (
          length(id) = 36 AND substr(id, 9, 1) = '-' AND
          substr(id, 14, 1) = '-' AND substr(id, 19, 1) = '-' AND
          substr(id, 24, 1) = '-' AND substr(id, 15, 1) = '4' AND
          substr(id, 20, 1) IN ('8', '9', 'a', 'b') AND
          length(replace(id, '-', '')) = 32 AND
          replace(id, '-', '') NOT GLOB '*[^0-9a-f]*'
        ),
        original_name TEXT NOT NULL CHECK (length(original_name) > 0),
        media_type TEXT NOT NULL CHECK (length(media_type) > 0),
        hash TEXT NOT NULL,
        byte_length INTEGER NOT NULL CHECK (byte_length >= 0),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL CHECK (updated_at >= created_at),
        current_revision INTEGER NOT NULL CHECK (current_revision >= 1),
        FOREIGN KEY (hash, byte_length)
          REFERENCES resource_objects(hash, byte_length),
        FOREIGN KEY (id, current_revision)
          REFERENCES resource_revisions(resource_id, revision)
          DEFERRABLE INITIALLY DEFERRED
      ) STRICT`,
      `CREATE INDEX resources_object ON resources(hash)`,
      `CREATE TRIGGER resource_identity_is_immutable
        BEFORE UPDATE OF id ON resources WHEN NEW.id <> OLD.id
        BEGIN SELECT RAISE(ABORT, 'Resource identity is immutable'); END`,
      `CREATE TABLE resource_change_sets (
        id TEXT PRIMARY KEY NOT NULL,
        resource_id TEXT NOT NULL REFERENCES resources(id),
        actor TEXT NOT NULL CHECK (length(actor) > 0),
        created_at TEXT NOT NULL,
        base_revision INTEGER NOT NULL CHECK (base_revision >= 0),
        new_revision INTEGER NOT NULL CHECK (
          new_revision = base_revision + 1
        ),
        UNIQUE (resource_id, new_revision),
        UNIQUE (id, resource_id, new_revision)
      ) STRICT`,
      `CREATE TABLE resource_revisions (
        resource_id TEXT NOT NULL REFERENCES resources(id),
        revision INTEGER NOT NULL CHECK (revision >= 1),
        original_name TEXT NOT NULL CHECK (length(original_name) > 0),
        media_type TEXT NOT NULL CHECK (length(media_type) > 0),
        hash TEXT NOT NULL,
        byte_length INTEGER NOT NULL CHECK (byte_length >= 0),
        actor TEXT NOT NULL CHECK (length(actor) > 0),
        created_at TEXT NOT NULL,
        change_set_id TEXT NOT NULL UNIQUE,
        PRIMARY KEY (resource_id, revision),
        FOREIGN KEY (hash, byte_length)
          REFERENCES resource_objects(hash, byte_length),
        FOREIGN KEY (change_set_id, resource_id, revision)
          REFERENCES resource_change_sets(id, resource_id, new_revision)
      ) STRICT`,
      `CREATE INDEX resource_revisions_object ON resource_revisions(hash)`,
      `CREATE TRIGGER resource_revision_is_immutable
        BEFORE UPDATE ON resource_revisions
        BEGIN SELECT RAISE(ABORT, 'Resource revision is immutable'); END`,
      `CREATE TABLE resource_receipts (
        actor TEXT NOT NULL CHECK (length(actor) > 0),
        idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) > 0),
        fingerprint TEXT NOT NULL CHECK (length(fingerprint) > 0),
        result_json TEXT NOT NULL CHECK (
          json_valid(result_json) AND json_type(result_json) = 'object'
        ),
        PRIMARY KEY (actor, idempotency_key)
      ) STRICT`,
      `CREATE TABLE resource_outbox (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        resource_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (resource_id, revision)
          REFERENCES resource_revisions(resource_id, revision)
      ) STRICT`,
      `CREATE TABLE resource_import_intents (
        actor TEXT NOT NULL CHECK (length(actor) > 0),
        idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) > 0),
        fingerprint TEXT NOT NULL CHECK (length(fingerprint) > 0),
        resource_id TEXT NOT NULL UNIQUE,
        stage_id TEXT NOT NULL UNIQUE CHECK (length(stage_id) > 0),
        hash TEXT CHECK (
          hash IS NULL OR
          (length(hash) = 64 AND hash NOT GLOB '*[^0-9a-f]*')
        ),
        byte_length INTEGER CHECK (byte_length >= 0),
        original_name TEXT NOT NULL CHECK (length(original_name) > 0),
        media_type TEXT NOT NULL CHECK (length(media_type) > 0),
        created_at TEXT NOT NULL,
        CHECK ((hash IS NULL) = (byte_length IS NULL)),
        PRIMARY KEY (actor, idempotency_key)
      ) STRICT`,
    ],
  },
  {
    version: 8,
    name: 'append-only-accepted-history',
    statements: [
      `CREATE TRIGGER note_revision_replace_rejected
        BEFORE INSERT ON note_revisions
        WHEN EXISTS (
          SELECT 1 FROM note_revisions WHERE
            (item_id = NEW.item_id AND revision = NEW.revision) OR
            change_set_id = NEW.change_set_id
        )
        BEGIN SELECT RAISE(ABORT, 'Note revision is immutable'); END`,
      `CREATE TRIGGER note_revision_update_rejected
        BEFORE UPDATE ON note_revisions
        BEGIN SELECT RAISE(ABORT, 'Note revision is immutable'); END`,
      `CREATE TRIGGER note_revision_delete_rejected
        BEFORE DELETE ON note_revisions
        BEGIN SELECT RAISE(ABORT, 'Note revision is immutable'); END`,
      `CREATE TRIGGER note_change_set_replace_rejected
        BEFORE INSERT ON note_change_sets
        WHEN EXISTS (
          SELECT 1 FROM note_change_sets WHERE
            id = NEW.id OR
            (item_id = NEW.item_id AND accepted_revision = NEW.accepted_revision)
        )
        BEGIN SELECT RAISE(ABORT, 'Note change set is immutable'); END`,
      `CREATE TRIGGER note_change_set_update_rejected
        BEFORE UPDATE ON note_change_sets
        BEGIN SELECT RAISE(ABORT, 'Note change set is immutable'); END`,
      `CREATE TRIGGER note_change_set_delete_rejected
        BEFORE DELETE ON note_change_sets
        BEGIN SELECT RAISE(ABORT, 'Note change set is immutable'); END`,
      `CREATE TRIGGER resource_revision_replace_rejected
        BEFORE INSERT ON resource_revisions
        WHEN EXISTS (
          SELECT 1 FROM resource_revisions WHERE
            (resource_id = NEW.resource_id AND revision = NEW.revision) OR
            change_set_id = NEW.change_set_id
        )
        BEGIN SELECT RAISE(ABORT, 'Resource revision is immutable'); END`,
      `CREATE TRIGGER resource_revision_delete_rejected
        BEFORE DELETE ON resource_revisions
        BEGIN SELECT RAISE(ABORT, 'Resource revision is immutable'); END`,
      `CREATE TRIGGER resource_change_set_replace_rejected
        BEFORE INSERT ON resource_change_sets
        WHEN EXISTS (
          SELECT 1 FROM resource_change_sets WHERE
            id = NEW.id OR
            (resource_id = NEW.resource_id AND new_revision = NEW.new_revision)
        )
        BEGIN SELECT RAISE(ABORT, 'Resource change set is immutable'); END`,
      `CREATE TRIGGER resource_change_set_update_rejected
        BEFORE UPDATE ON resource_change_sets
        BEGIN SELECT RAISE(ABORT, 'Resource change set is immutable'); END`,
      `CREATE TRIGGER resource_change_set_delete_rejected
        BEFORE DELETE ON resource_change_sets
        BEGIN SELECT RAISE(ABORT, 'Resource change set is immutable'); END`,
    ],
  },
  {
    version: 9,
    name: 'durable-containers-and-memberships',
    statements: [
      `CREATE TABLE container_change_sets (
        id TEXT PRIMARY KEY NOT NULL,
        item_id TEXT NOT NULL REFERENCES content_items(id),
        actor TEXT NOT NULL CHECK (length(actor) > 0),
        occurred_at TEXT NOT NULL,
        UNIQUE (item_id),
        UNIQUE (id, item_id)
      ) STRICT`,
      `CREATE TABLE container_revisions (
        item_id TEXT NOT NULL REFERENCES content_items(id),
        revision INTEGER NOT NULL CHECK (revision = 1),
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('project', 'collection')),
        actor TEXT NOT NULL CHECK (length(actor) > 0),
        created_at TEXT NOT NULL,
        change_set_id TEXT NOT NULL UNIQUE,
        PRIMARY KEY (item_id, revision),
        FOREIGN KEY (change_set_id, item_id)
          REFERENCES container_change_sets(id, item_id)
      ) STRICT`,
      `CREATE TABLE container_receipts (
        actor TEXT NOT NULL CHECK (length(actor) > 0),
        idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) > 0),
        fingerprint TEXT NOT NULL CHECK (length(fingerprint) > 0),
        result_json TEXT NOT NULL CHECK (
          json_valid(result_json) AND json_type(result_json) = 'object'
        ),
        PRIMARY KEY (actor, idempotency_key)
      ) STRICT`,
      `CREATE TABLE container_outbox (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        item_id TEXT NOT NULL REFERENCES content_items(id),
        created_at TEXT NOT NULL
      ) STRICT`,
      `CREATE TABLE membership_heads (
        container_id TEXT NOT NULL REFERENCES content_items(id),
        member_id TEXT NOT NULL REFERENCES content_items(id),
        current_revision INTEGER NOT NULL CHECK (current_revision >= 1),
        attached INTEGER NOT NULL CHECK (attached IN (0, 1)),
        PRIMARY KEY (container_id, member_id)
      ) STRICT`,
      `CREATE TABLE membership_change_sets (
        id TEXT PRIMARY KEY NOT NULL,
        container_id TEXT NOT NULL REFERENCES content_items(id),
        member_id TEXT NOT NULL REFERENCES content_items(id),
        actor TEXT NOT NULL CHECK (length(actor) > 0),
        occurred_at TEXT NOT NULL,
        base_revision INTEGER NOT NULL CHECK (base_revision >= 0),
        accepted_revision INTEGER NOT NULL CHECK (
          accepted_revision = base_revision + 1
        ),
        attached INTEGER NOT NULL CHECK (attached IN (0, 1)),
        UNIQUE (container_id, member_id, accepted_revision)
      ) STRICT`,
      `CREATE TABLE membership_receipts (
        actor TEXT NOT NULL CHECK (length(actor) > 0),
        idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) > 0),
        fingerprint TEXT NOT NULL CHECK (length(fingerprint) > 0),
        result_json TEXT NOT NULL CHECK (
          json_valid(result_json) AND json_type(result_json) = 'object'
        ),
        PRIMARY KEY (actor, idempotency_key)
      ) STRICT`,
      `CREATE TABLE membership_outbox (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        container_id TEXT NOT NULL,
        member_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision >= 1),
        attached INTEGER NOT NULL CHECK (attached IN (0, 1)),
        created_at TEXT NOT NULL,
        FOREIGN KEY (container_id, member_id, revision)
          REFERENCES membership_change_sets(
            container_id, member_id, accepted_revision
          )
      ) STRICT`,
      `INSERT INTO membership_change_sets
        (id, container_id, member_id, actor, occurred_at,
         base_revision, accepted_revision, attached)
        SELECT 'baseline:' || m.container_id || ':' || m.member_id,
          m.container_id, m.member_id, 'migration:v8', c.updated_at,
          0, 1, 1
        FROM item_memberships m
        JOIN content_items c ON c.id = m.container_id`,
      `INSERT INTO membership_heads
        (container_id, member_id, current_revision, attached)
        SELECT container_id, member_id, 1, 1 FROM item_memberships`,
      `CREATE TRIGGER container_revision_replace_rejected
        BEFORE INSERT ON container_revisions
        WHEN EXISTS (
          SELECT 1 FROM container_revisions WHERE
            item_id = NEW.item_id OR change_set_id = NEW.change_set_id
        )
        BEGIN SELECT RAISE(ABORT, 'Container revision is immutable'); END`,
      `CREATE TRIGGER container_revision_update_rejected
        BEFORE UPDATE ON container_revisions
        BEGIN SELECT RAISE(ABORT, 'Container revision is immutable'); END`,
      `CREATE TRIGGER container_revision_delete_rejected
        BEFORE DELETE ON container_revisions
        BEGIN SELECT RAISE(ABORT, 'Container revision is immutable'); END`,
      `CREATE TRIGGER container_change_set_replace_rejected
        BEFORE INSERT ON container_change_sets
        WHEN EXISTS (
          SELECT 1 FROM container_change_sets WHERE
            id = NEW.id OR item_id = NEW.item_id
        )
        BEGIN SELECT RAISE(ABORT, 'Container change set is immutable'); END`,
      `CREATE TRIGGER container_change_set_update_rejected
        BEFORE UPDATE ON container_change_sets
        BEGIN SELECT RAISE(ABORT, 'Container change set is immutable'); END`,
      `CREATE TRIGGER container_change_set_delete_rejected
        BEFORE DELETE ON container_change_sets
        BEGIN SELECT RAISE(ABORT, 'Container change set is immutable'); END`,
      `CREATE TRIGGER membership_change_set_replace_rejected
        BEFORE INSERT ON membership_change_sets
        WHEN EXISTS (
          SELECT 1 FROM membership_change_sets WHERE
            id = NEW.id OR
            (container_id = NEW.container_id AND member_id = NEW.member_id
              AND accepted_revision = NEW.accepted_revision)
        )
        BEGIN SELECT RAISE(ABORT, 'Membership change set is immutable'); END`,
      `CREATE TRIGGER membership_change_set_update_rejected
        BEFORE UPDATE ON membership_change_sets
        BEGIN SELECT RAISE(ABORT, 'Membership change set is immutable'); END`,
      `CREATE TRIGGER membership_change_set_delete_rejected
        BEFORE DELETE ON membership_change_sets
        BEGIN SELECT RAISE(ABORT, 'Membership change set is immutable'); END`,
    ],
  },
  {
    version: 10,
    name: 'recoverable-container-lifecycle',
    statements: [
      `CREATE TABLE container_lifecycle_heads (
        item_id TEXT PRIMARY KEY NOT NULL REFERENCES content_items(id),
        current_revision INTEGER NOT NULL CHECK (current_revision >= 1),
        active INTEGER NOT NULL CHECK (active IN (0, 1))
      ) STRICT`,
      `CREATE TABLE container_lifecycle_change_sets (
        id TEXT PRIMARY KEY NOT NULL,
        item_id TEXT NOT NULL REFERENCES content_items(id),
        actor TEXT NOT NULL CHECK (length(actor) > 0),
        occurred_at TEXT NOT NULL,
        base_revision INTEGER NOT NULL CHECK (base_revision >= 0),
        accepted_revision INTEGER NOT NULL CHECK (accepted_revision = base_revision + 1),
        active INTEGER NOT NULL CHECK (active IN (0, 1)),
        UNIQUE (item_id, accepted_revision),
        UNIQUE (id, item_id, accepted_revision)
      ) STRICT`,
      `CREATE TABLE container_lifecycle_revisions (
        item_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision >= 1),
        active INTEGER NOT NULL CHECK (active IN (0, 1)),
        change_set_id TEXT NOT NULL UNIQUE,
        PRIMARY KEY (item_id, revision),
        FOREIGN KEY (change_set_id, item_id, revision)
          REFERENCES container_lifecycle_change_sets(id, item_id, accepted_revision)
      ) STRICT`,
      `INSERT INTO container_lifecycle_heads (item_id,current_revision,active)
        SELECT id,1,1 FROM content_items WHERE type IN ('project','collection')`,
      `INSERT INTO container_lifecycle_change_sets
        (id,item_id,actor,occurred_at,base_revision,accepted_revision,active)
        SELECT 'baseline:' || id,id,'migration:v10',created_at,0,1,1
        FROM content_items WHERE type IN ('project','collection')`,
      `INSERT INTO container_lifecycle_revisions (item_id,revision,active,change_set_id)
        SELECT id,1,1,'baseline:' || id FROM content_items
        WHERE type IN ('project','collection')`,
      `CREATE TRIGGER lifecycle_revision_update_rejected BEFORE UPDATE ON container_lifecycle_revisions
        BEGIN SELECT RAISE(ABORT, 'Container lifecycle revision is immutable'); END`,
      `CREATE TRIGGER lifecycle_revision_delete_rejected BEFORE DELETE ON container_lifecycle_revisions
        BEGIN SELECT RAISE(ABORT, 'Container lifecycle revision is immutable'); END`,
      `CREATE TRIGGER lifecycle_revision_replace_rejected BEFORE INSERT ON container_lifecycle_revisions
        WHEN EXISTS (SELECT 1 FROM container_lifecycle_revisions WHERE
          (item_id=NEW.item_id AND revision=NEW.revision) OR change_set_id=NEW.change_set_id)
        BEGIN SELECT RAISE(ABORT, 'Container lifecycle revision is immutable'); END`,
      `CREATE TRIGGER lifecycle_change_set_replace_rejected BEFORE INSERT ON container_lifecycle_change_sets
        WHEN EXISTS (SELECT 1 FROM container_lifecycle_change_sets WHERE
          id=NEW.id OR (item_id=NEW.item_id AND accepted_revision=NEW.accepted_revision))
        BEGIN SELECT RAISE(ABORT, 'Container lifecycle change set is immutable'); END`,
      `CREATE TRIGGER lifecycle_change_set_update_rejected BEFORE UPDATE ON container_lifecycle_change_sets
        BEGIN SELECT RAISE(ABORT, 'Container lifecycle change set is immutable'); END`,
      `CREATE TRIGGER lifecycle_change_set_delete_rejected BEFORE DELETE ON container_lifecycle_change_sets
        BEGIN SELECT RAISE(ABORT, 'Container lifecycle change set is immutable'); END`,
    ],
  },
  {
    version: 11,
    name: 'accepted-change-attribution',
    statements: [
      ...[
        'note_change_sets',
        'resource_change_sets',
        'container_change_sets',
        'container_lifecycle_change_sets',
        'membership_change_sets',
      ].flatMap((table) => [
        `ALTER TABLE ${table} ADD COLUMN authorship_kind TEXT NOT NULL DEFAULT 'unknown' CHECK (authorship_kind IN ('unknown', 'human', 'agent'))`,
        `ALTER TABLE ${table} ADD COLUMN external_session_id TEXT CHECK (external_session_id IS NULL OR length(external_session_id) > 0)`,
      ]),
      `ALTER TABLE resource_import_intents ADD COLUMN actor_identity TEXT`,
      `ALTER TABLE resource_import_intents ADD COLUMN authorship_kind TEXT NOT NULL DEFAULT 'unknown' CHECK (authorship_kind IN ('unknown', 'human', 'agent'))`,
      `ALTER TABLE resource_import_intents ADD COLUMN external_session_id TEXT CHECK (external_session_id IS NULL OR length(external_session_id) > 0)`,
    ],
  },
  {
    version: 12,
    name: 'atomic-grouped-change-sets',
    statements: [
      `CREATE TABLE grouped_change_sets (
        id TEXT PRIMARY KEY NOT NULL,
        actor TEXT NOT NULL CHECK (length(actor) > 0),
        occurred_at TEXT NOT NULL,
        step_count INTEGER NOT NULL CHECK (step_count BETWEEN 1 AND 32),
        authorship_kind TEXT NOT NULL CHECK (authorship_kind IN ('human','agent')),
        external_session_id TEXT CHECK (external_session_id IS NULL OR length(external_session_id) > 0)
      ) STRICT`,
      ...[
        'note_change_sets',
        'container_change_sets',
        'container_lifecycle_change_sets',
        'membership_change_sets',
      ].flatMap((table) => [
        `ALTER TABLE ${table} ADD COLUMN group_id TEXT REFERENCES grouped_change_sets(id)`,
        `ALTER TABLE ${table} ADD COLUMN group_step INTEGER CHECK (group_step BETWEEN 1 AND 32)`,
        `CREATE TRIGGER ${table}_group_pair BEFORE INSERT ON ${table}
          WHEN (NEW.group_id IS NULL) <> (NEW.group_step IS NULL)
          BEGIN SELECT RAISE(ABORT, 'Incomplete group membership'); END`,
      ]),
      `CREATE TRIGGER grouped_change_set_update_rejected BEFORE UPDATE ON grouped_change_sets
        BEGIN SELECT RAISE(ABORT, 'Grouped change set is immutable'); END`,
      `CREATE TRIGGER grouped_change_set_delete_rejected BEFORE DELETE ON grouped_change_sets
        BEGIN SELECT RAISE(ABORT, 'Grouped change set is immutable'); END`,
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
