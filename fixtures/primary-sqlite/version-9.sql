-- Frozen schema 9 format with durable containers and memberships.
PRAGMA application_id = 1095911745;
PRAGMA user_version = 9;
CREATE TABLE ariadne_schema (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  version INTEGER NOT NULL CHECK (version >= 1)
) STRICT;
INSERT INTO ariadne_schema VALUES (1, 9);
CREATE TABLE ariadne_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL
) STRICT;
INSERT INTO ariadne_migrations VALUES (2, 'record-schema-migrations');
INSERT INTO ariadne_migrations VALUES (3, 'stable-typed-content');
INSERT INTO ariadne_migrations VALUES (4, 'versioned-editor-documents');
INSERT INTO ariadne_migrations VALUES (5, 'durable-note-revisions');
INSERT INTO ariadne_migrations VALUES (6, 'relational-relationships');
INSERT INTO ariadne_migrations VALUES (7, 'immutable-resource-originals');
INSERT INTO ariadne_migrations VALUES (8, 'append-only-accepted-history');
INSERT INTO ariadne_migrations VALUES (9, 'durable-containers-and-memberships');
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

CREATE TABLE resource_objects (
        hash TEXT PRIMARY KEY NOT NULL CHECK (
          length(hash) = 64 AND hash NOT GLOB '*[^0-9a-f]*'
        ),
        byte_length INTEGER NOT NULL CHECK (byte_length >= 0),
        created_at TEXT NOT NULL,
        UNIQUE (hash, byte_length)
      ) STRICT;
CREATE TRIGGER resource_object_metadata_is_immutable
        BEFORE UPDATE ON resource_objects
        BEGIN SELECT RAISE(ABORT, 'Resource object metadata is immutable'); END;
CREATE TABLE resources (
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
      ) STRICT;
CREATE INDEX resources_object ON resources(hash);
CREATE TRIGGER resource_identity_is_immutable
        BEFORE UPDATE OF id ON resources WHEN NEW.id <> OLD.id
        BEGIN SELECT RAISE(ABORT, 'Resource identity is immutable'); END;
CREATE TABLE resource_change_sets (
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
      ) STRICT;
CREATE TABLE resource_revisions (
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
      ) STRICT;
CREATE INDEX resource_revisions_object ON resource_revisions(hash);
CREATE TRIGGER resource_revision_is_immutable
        BEFORE UPDATE ON resource_revisions
        BEGIN SELECT RAISE(ABORT, 'Resource revision is immutable'); END;
CREATE TABLE resource_receipts (
        actor TEXT NOT NULL CHECK (length(actor) > 0),
        idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) > 0),
        fingerprint TEXT NOT NULL CHECK (length(fingerprint) > 0),
        result_json TEXT NOT NULL CHECK (
          json_valid(result_json) AND json_type(result_json) = 'object'
        ),
        PRIMARY KEY (actor, idempotency_key)
      ) STRICT;
CREATE TABLE resource_outbox (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        resource_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (resource_id, revision)
          REFERENCES resource_revisions(resource_id, revision)
      ) STRICT;
CREATE TABLE resource_import_intents (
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
      ) STRICT;
INSERT INTO resource_objects VALUES
  ('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 4, '2026-09-22T10:00:00.000Z'),
  ('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 5, '2026-09-22T11:00:00.000Z');
BEGIN;
INSERT INTO resources VALUES (
  '13f480d2-e6dd-4c81-b178-3a0f76e576c9', 'new-image.png', 'image/png',
  'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 5,
  '2026-09-22T10:00:00.000Z', '2026-09-22T11:00:00.000Z', 2
);
INSERT INTO resource_change_sets VALUES
  ('resource:create', '13f480d2-e6dd-4c81-b178-3a0f76e576c9', 'local:owner', '2026-09-22T10:00:00.000Z', 0, 1),
  ('resource:replace', '13f480d2-e6dd-4c81-b178-3a0f76e576c9', 'local:owner', '2026-09-22T11:00:00.000Z', 1, 2);
INSERT INTO resource_revisions VALUES
  ('13f480d2-e6dd-4c81-b178-3a0f76e576c9', 1, 'image.png', 'image/png',
   'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 4,
   'local:owner', '2026-09-22T10:00:00.000Z', 'resource:create'),
  ('13f480d2-e6dd-4c81-b178-3a0f76e576c9', 2, 'new-image.png', 'image/png',
   'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 5,
   'local:owner', '2026-09-22T11:00:00.000Z', 'resource:replace');
INSERT INTO resource_outbox VALUES
  (1, '13f480d2-e6dd-4c81-b178-3a0f76e576c9', 1, '2026-09-22T10:00:00.000Z'),
  (2, '13f480d2-e6dd-4c81-b178-3a0f76e576c9', 2, '2026-09-22T11:00:00.000Z');
INSERT INTO resource_receipts VALUES
  ('local:owner', 'resource-key', 'resource-fingerprint',
   '{"status":"imported","resource":{"id":"13f480d2-e6dd-4c81-b178-3a0f76e576c9"},"sequence":2}');
COMMIT;
INSERT INTO note_outbox VALUES
  (1, '87ef915e-06fc-4d13-8f50-4c66b724ce74', 1, '2026-09-21T10:00:00.000Z');
INSERT INTO note_receipts VALUES
  ('local:owner', 'note-key', 'note-fingerprint',
   '{"status":"saved","itemId":"87ef915e-06fc-4d13-8f50-4c66b724ce74","revision":1,"sequence":1}');
INSERT INTO resource_import_intents VALUES
  ('local:owner', 'pending-key', 'pending-fingerprint',
   'e42853d3-6c10-4af1-bc14-14c7830923b3', 'pending-stage', NULL, NULL,
   'pending.png', 'image/png', '2026-09-22T12:00:00.000Z');
INSERT INTO note_change_sets VALUES (
  'note:save', '87ef915e-06fc-4d13-8f50-4c66b724ce74',
  'local:owner', '2026-09-22T13:00:00.000Z', 1, 2
);
INSERT INTO note_revisions
  SELECT item_id, 2, 'Renamed note', payload_json, 'local:owner',
    '2026-09-22T13:00:00.000Z', 'note:save'
  FROM note_revisions WHERE item_id = '87ef915e-06fc-4d13-8f50-4c66b724ce74'
    AND revision = 1;
UPDATE content_items SET title = 'Renamed note',
  updated_at = '2026-09-22T13:00:00.000Z'
  WHERE id = '87ef915e-06fc-4d13-8f50-4c66b724ce74';
UPDATE note_heads SET current_revision = 2
  WHERE item_id = '87ef915e-06fc-4d13-8f50-4c66b724ce74';
INSERT INTO note_outbox VALUES
  (2, '87ef915e-06fc-4d13-8f50-4c66b724ce74', 2,
   '2026-09-22T13:00:00.000Z');
CREATE TRIGGER note_revision_replace_rejected
        BEFORE INSERT ON note_revisions
        WHEN EXISTS (
          SELECT 1 FROM note_revisions WHERE
            (item_id = NEW.item_id AND revision = NEW.revision) OR
            change_set_id = NEW.change_set_id
        )
        BEGIN SELECT RAISE(ABORT, 'Note revision is immutable'); END;
CREATE TRIGGER note_revision_update_rejected
        BEFORE UPDATE ON note_revisions
        BEGIN SELECT RAISE(ABORT, 'Note revision is immutable'); END;
CREATE TRIGGER note_revision_delete_rejected
        BEFORE DELETE ON note_revisions
        BEGIN SELECT RAISE(ABORT, 'Note revision is immutable'); END;
CREATE TRIGGER note_change_set_replace_rejected
        BEFORE INSERT ON note_change_sets
        WHEN EXISTS (
          SELECT 1 FROM note_change_sets WHERE
            id = NEW.id OR
            (item_id = NEW.item_id AND accepted_revision = NEW.accepted_revision)
        )
        BEGIN SELECT RAISE(ABORT, 'Note change set is immutable'); END;
CREATE TRIGGER note_change_set_update_rejected
        BEFORE UPDATE ON note_change_sets
        BEGIN SELECT RAISE(ABORT, 'Note change set is immutable'); END;
CREATE TRIGGER note_change_set_delete_rejected
        BEFORE DELETE ON note_change_sets
        BEGIN SELECT RAISE(ABORT, 'Note change set is immutable'); END;
CREATE TRIGGER resource_revision_replace_rejected
        BEFORE INSERT ON resource_revisions
        WHEN EXISTS (
          SELECT 1 FROM resource_revisions WHERE
            (resource_id = NEW.resource_id AND revision = NEW.revision) OR
            change_set_id = NEW.change_set_id
        )
        BEGIN SELECT RAISE(ABORT, 'Resource revision is immutable'); END;
CREATE TRIGGER resource_revision_delete_rejected
        BEFORE DELETE ON resource_revisions
        BEGIN SELECT RAISE(ABORT, 'Resource revision is immutable'); END;
CREATE TRIGGER resource_change_set_replace_rejected
        BEFORE INSERT ON resource_change_sets
        WHEN EXISTS (
          SELECT 1 FROM resource_change_sets WHERE
            id = NEW.id OR
            (resource_id = NEW.resource_id AND new_revision = NEW.new_revision)
        )
        BEGIN SELECT RAISE(ABORT, 'Resource change set is immutable'); END;
CREATE TRIGGER resource_change_set_update_rejected
        BEFORE UPDATE ON resource_change_sets
        BEGIN SELECT RAISE(ABORT, 'Resource change set is immutable'); END;
CREATE TRIGGER resource_change_set_delete_rejected
        BEFORE DELETE ON resource_change_sets
        BEGIN SELECT RAISE(ABORT, 'Resource change set is immutable'); END;

CREATE TABLE container_change_sets (
        id TEXT PRIMARY KEY NOT NULL,
        item_id TEXT NOT NULL REFERENCES content_items(id),
        actor TEXT NOT NULL CHECK (length(actor) > 0),
        occurred_at TEXT NOT NULL,
        UNIQUE (item_id),
        UNIQUE (id, item_id)
      ) STRICT;
CREATE TABLE container_revisions (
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
      ) STRICT;
CREATE TABLE container_receipts (
        actor TEXT NOT NULL CHECK (length(actor) > 0),
        idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) > 0),
        fingerprint TEXT NOT NULL CHECK (length(fingerprint) > 0),
        result_json TEXT NOT NULL CHECK (
          json_valid(result_json) AND json_type(result_json) = 'object'
        ),
        PRIMARY KEY (actor, idempotency_key)
      ) STRICT;
CREATE TABLE container_outbox (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        item_id TEXT NOT NULL REFERENCES content_items(id),
        created_at TEXT NOT NULL
      ) STRICT;
CREATE TABLE membership_heads (
        container_id TEXT NOT NULL REFERENCES content_items(id),
        member_id TEXT NOT NULL REFERENCES content_items(id),
        current_revision INTEGER NOT NULL CHECK (current_revision >= 1),
        attached INTEGER NOT NULL CHECK (attached IN (0, 1)),
        PRIMARY KEY (container_id, member_id)
      ) STRICT;
CREATE TABLE membership_change_sets (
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
      ) STRICT;
CREATE TABLE membership_receipts (
        actor TEXT NOT NULL CHECK (length(actor) > 0),
        idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) > 0),
        fingerprint TEXT NOT NULL CHECK (length(fingerprint) > 0),
        result_json TEXT NOT NULL CHECK (
          json_valid(result_json) AND json_type(result_json) = 'object'
        ),
        PRIMARY KEY (actor, idempotency_key)
      ) STRICT;
CREATE TABLE membership_outbox (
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
      ) STRICT;
INSERT INTO membership_change_sets
        (id, container_id, member_id, actor, occurred_at,
         base_revision, accepted_revision, attached)
        SELECT 'baseline:' || m.container_id || ':' || m.member_id,
          m.container_id, m.member_id, 'migration:v8', c.updated_at,
          0, 1, 1
        FROM item_memberships m
        JOIN content_items c ON c.id = m.container_id;
INSERT INTO membership_heads
        (container_id, member_id, current_revision, attached)
        SELECT container_id, member_id, 1, 1 FROM item_memberships;
CREATE TRIGGER container_revision_replace_rejected
        BEFORE INSERT ON container_revisions
        WHEN EXISTS (
          SELECT 1 FROM container_revisions WHERE
            item_id = NEW.item_id OR change_set_id = NEW.change_set_id
        )
        BEGIN SELECT RAISE(ABORT, 'Container revision is immutable'); END;
CREATE TRIGGER container_revision_update_rejected
        BEFORE UPDATE ON container_revisions
        BEGIN SELECT RAISE(ABORT, 'Container revision is immutable'); END;
CREATE TRIGGER container_revision_delete_rejected
        BEFORE DELETE ON container_revisions
        BEGIN SELECT RAISE(ABORT, 'Container revision is immutable'); END;
CREATE TRIGGER container_change_set_replace_rejected
        BEFORE INSERT ON container_change_sets
        WHEN EXISTS (
          SELECT 1 FROM container_change_sets WHERE
            id = NEW.id OR item_id = NEW.item_id
        )
        BEGIN SELECT RAISE(ABORT, 'Container change set is immutable'); END;
CREATE TRIGGER container_change_set_update_rejected
        BEFORE UPDATE ON container_change_sets
        BEGIN SELECT RAISE(ABORT, 'Container change set is immutable'); END;
CREATE TRIGGER container_change_set_delete_rejected
        BEFORE DELETE ON container_change_sets
        BEGIN SELECT RAISE(ABORT, 'Container change set is immutable'); END;
CREATE TRIGGER membership_change_set_replace_rejected
        BEFORE INSERT ON membership_change_sets
        WHEN EXISTS (
          SELECT 1 FROM membership_change_sets WHERE
            id = NEW.id OR
            (container_id = NEW.container_id AND member_id = NEW.member_id
              AND accepted_revision = NEW.accepted_revision)
        )
        BEGIN SELECT RAISE(ABORT, 'Membership change set is immutable'); END;
CREATE TRIGGER membership_change_set_update_rejected
        BEFORE UPDATE ON membership_change_sets
        BEGIN SELECT RAISE(ABORT, 'Membership change set is immutable'); END;
CREATE TRIGGER membership_change_set_delete_rejected
        BEFORE DELETE ON membership_change_sets
        BEGIN SELECT RAISE(ABORT, 'Membership change set is immutable'); END;
