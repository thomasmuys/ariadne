-- Released schema 6 format, transcribed independently of current migrations.
PRAGMA application_id = 1095911745;
PRAGMA user_version = 6;
CREATE TABLE ariadne_schema (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  version INTEGER NOT NULL CHECK (version >= 1)
) STRICT;
INSERT INTO ariadne_schema VALUES (1, 6);
CREATE TABLE ariadne_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL
) STRICT;
INSERT INTO ariadne_migrations VALUES (2, 'record-schema-migrations');
INSERT INTO ariadne_migrations VALUES (3, 'stable-typed-content');
INSERT INTO ariadne_migrations VALUES (4, 'versioned-editor-documents');
INSERT INTO ariadne_migrations VALUES (5, 'durable-note-revisions');
INSERT INTO ariadne_migrations VALUES (6, 'relational-relationships');
CREATE TABLE content_items (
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
) STRICT;
CREATE TRIGGER content_identity_is_immutable
  BEFORE UPDATE OF id ON content_items WHEN NEW.id <> OLD.id
  BEGIN SELECT RAISE(ABORT, 'Content item identity is immutable'); END;
INSERT INTO content_items VALUES (
  '87ef915e-06fc-4d13-8f50-4c66b724ce74', 'Old note',
  '2026-09-21T10:00:00.000Z', '2026-09-21T10:00:00.000Z',
  'note', 2, '{"editor":{"formatVersion":1,"document":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"First line"}]}]}}}'
);
INSERT INTO content_items VALUES (
  'a91fc68e-bd27-4f55-915b-598f4f92aa17', 'Future note',
  '2026-09-21T10:00:00.000Z', '2026-09-21T10:00:00.000Z',
  'note', 9, '{ "future": [1,2] }'
);
CREATE TABLE note_heads (
  item_id TEXT PRIMARY KEY REFERENCES content_items(id),
  current_revision INTEGER NOT NULL CHECK (current_revision >= 1)
) STRICT;
CREATE TABLE note_change_sets (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES content_items(id),
  actor TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  base_revision INTEGER NOT NULL CHECK (base_revision >= 0),
  accepted_revision INTEGER NOT NULL CHECK (accepted_revision = base_revision + 1),
  UNIQUE (item_id, accepted_revision)
) STRICT;
CREATE TABLE note_revisions (
  item_id TEXT NOT NULL REFERENCES content_items(id),
  revision INTEGER NOT NULL CHECK (revision >= 1),
  title TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL,
  change_set_id TEXT NOT NULL UNIQUE REFERENCES note_change_sets(id),
  PRIMARY KEY (item_id, revision)
) STRICT;
CREATE TABLE note_receipts (
  actor TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  result_json TEXT NOT NULL CHECK (json_valid(result_json)),
  PRIMARY KEY (actor, idempotency_key)
) STRICT;
CREATE TABLE note_outbox (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id TEXT NOT NULL REFERENCES content_items(id),
  revision INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (item_id, revision) REFERENCES note_revisions(item_id, revision)
) STRICT;
INSERT INTO note_heads VALUES ('87ef915e-06fc-4d13-8f50-4c66b724ce74', 1);
INSERT INTO note_change_sets VALUES (
  'baseline:87ef915e-06fc-4d13-8f50-4c66b724ce74',
  '87ef915e-06fc-4d13-8f50-4c66b724ce74', 'system:migration',
  '2026-09-21T10:00:00.000Z', 0, 1
);
INSERT INTO note_revisions VALUES (
  '87ef915e-06fc-4d13-8f50-4c66b724ce74', 1, 'Old note',
  '{"editor":{"formatVersion":1,"document":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"First line"}]}]}}}',
  'system:migration', '2026-09-21T10:00:00.000Z',
  'baseline:87ef915e-06fc-4d13-8f50-4c66b724ce74'
);
CREATE TABLE item_links (
  source_id TEXT NOT NULL REFERENCES content_items(id),
  target_id TEXT NOT NULL REFERENCES content_items(id),
  PRIMARY KEY (source_id, target_id)
) STRICT;
CREATE INDEX item_links_reverse ON item_links(target_id, source_id);
CREATE TABLE item_memberships (
  container_id TEXT NOT NULL REFERENCES content_items(id),
  member_id TEXT NOT NULL REFERENCES content_items(id),
  CHECK (container_id <> member_id),
  PRIMARY KEY (container_id, member_id)
) STRICT;
CREATE INDEX item_memberships_reverse ON item_memberships(member_id, container_id);
CREATE TRIGGER membership_container_insert
  BEFORE INSERT ON item_memberships
  WHEN NOT EXISTS (
    SELECT 1 FROM content_items
    WHERE id = NEW.container_id AND type IN ('project', 'collection')
  )
  BEGIN SELECT RAISE(ABORT, 'Membership requires a project or collection'); END;
CREATE TRIGGER membership_container_update
  BEFORE UPDATE OF container_id ON item_memberships
  WHEN NOT EXISTS (
    SELECT 1 FROM content_items
    WHERE id = NEW.container_id AND type IN ('project', 'collection')
  )
  BEGIN SELECT RAISE(ABORT, 'Membership requires a project or collection'); END;
CREATE TRIGGER membership_container_type_guard
  BEFORE UPDATE OF type ON content_items
  WHEN NEW.type NOT IN ('project', 'collection') AND
    EXISTS (SELECT 1 FROM item_memberships WHERE container_id = OLD.id)
  BEGIN SELECT RAISE(ABORT, 'Container has memberships'); END;
INSERT INTO content_items VALUES (
  '196d4838-0e04-4de1-9811-42e96b5107e8', 'Project',
  '2026-09-21T10:00:00.000Z', '2026-09-21T10:00:00.000Z',
  'project', 1, '{}'
);
INSERT INTO item_links VALUES (
  '87ef915e-06fc-4d13-8f50-4c66b724ce74',
  'a91fc68e-bd27-4f55-915b-598f4f92aa17'
);
INSERT INTO item_memberships VALUES (
  '196d4838-0e04-4de1-9811-42e96b5107e8',
  '87ef915e-06fc-4d13-8f50-4c66b724ce74'
);
