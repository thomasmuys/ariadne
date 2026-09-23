-- Frozen schema 10 fixture from reviewed #21 migration, including accepted history.
PRAGMA foreign_keys = OFF;
PRAGMA application_id = 1095911745;
PRAGMA user_version = 10;
BEGIN TRANSACTION;
CREATE TABLE ariadne_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL
) STRICT;
INSERT INTO "ariadne_migrations" VALUES(2,'record-schema-migrations');
INSERT INTO "ariadne_migrations" VALUES(3,'stable-typed-content');
INSERT INTO "ariadne_migrations" VALUES(4,'versioned-editor-documents');
INSERT INTO "ariadne_migrations" VALUES(5,'durable-note-revisions');
INSERT INTO "ariadne_migrations" VALUES(6,'relational-relationships');
INSERT INTO "ariadne_migrations" VALUES(7,'immutable-resource-originals');
INSERT INTO "ariadne_migrations" VALUES(8,'append-only-accepted-history');
INSERT INTO "ariadne_migrations" VALUES(9,'durable-containers-and-memberships');
INSERT INTO "ariadne_migrations" VALUES(10,'recoverable-container-lifecycle');
CREATE TABLE ariadne_schema (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  version INTEGER NOT NULL CHECK (version >= 1)
) STRICT;
INSERT INTO "ariadne_schema" VALUES(1,10);
CREATE TABLE container_change_sets (
        id TEXT PRIMARY KEY NOT NULL,
        item_id TEXT NOT NULL REFERENCES content_items(id),
        actor TEXT NOT NULL CHECK (length(actor) > 0),
        occurred_at TEXT NOT NULL,
        UNIQUE (item_id),
        UNIQUE (id, item_id)
      ) STRICT;
INSERT INTO "container_change_sets" VALUES('container:fixture','8bba933e-dbbe-4e19-9168-82b8da849cc8','legacy:owner','2026-09-22T14:00:00.000Z');
CREATE TABLE container_lifecycle_change_sets (
        id TEXT PRIMARY KEY NOT NULL,
        item_id TEXT NOT NULL REFERENCES content_items(id),
        actor TEXT NOT NULL CHECK (length(actor) > 0),
        occurred_at TEXT NOT NULL,
        base_revision INTEGER NOT NULL CHECK (base_revision >= 0),
        accepted_revision INTEGER NOT NULL CHECK (accepted_revision = base_revision + 1),
        active INTEGER NOT NULL CHECK (active IN (0, 1)),
        UNIQUE (item_id, accepted_revision),
        UNIQUE (id, item_id, accepted_revision)
      ) STRICT;
INSERT INTO "container_lifecycle_change_sets" VALUES('baseline:196d4838-0e04-4de1-9811-42e96b5107e8','196d4838-0e04-4de1-9811-42e96b5107e8','migration:v10','2026-09-21T10:00:00.000Z',0,1,1);
INSERT INTO "container_lifecycle_change_sets" VALUES('initial:container:fixture','8bba933e-dbbe-4e19-9168-82b8da849cc8','legacy:owner','2026-09-22T14:00:00.000Z',0,1,1);
CREATE TABLE container_lifecycle_heads (
        item_id TEXT PRIMARY KEY NOT NULL REFERENCES content_items(id),
        current_revision INTEGER NOT NULL CHECK (current_revision >= 1),
        active INTEGER NOT NULL CHECK (active IN (0, 1))
      ) STRICT;
INSERT INTO "container_lifecycle_heads" VALUES('196d4838-0e04-4de1-9811-42e96b5107e8',1,1);
INSERT INTO "container_lifecycle_heads" VALUES('8bba933e-dbbe-4e19-9168-82b8da849cc8',1,1);
CREATE TABLE container_lifecycle_revisions (
        item_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision >= 1),
        active INTEGER NOT NULL CHECK (active IN (0, 1)),
        change_set_id TEXT NOT NULL UNIQUE,
        PRIMARY KEY (item_id, revision),
        FOREIGN KEY (change_set_id, item_id, revision)
          REFERENCES container_lifecycle_change_sets(id, item_id, accepted_revision)
      ) STRICT;
INSERT INTO "container_lifecycle_revisions" VALUES('196d4838-0e04-4de1-9811-42e96b5107e8',1,1,'baseline:196d4838-0e04-4de1-9811-42e96b5107e8');
INSERT INTO "container_lifecycle_revisions" VALUES('8bba933e-dbbe-4e19-9168-82b8da849cc8',1,1,'initial:container:fixture');
CREATE TABLE container_outbox (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        item_id TEXT NOT NULL REFERENCES content_items(id),
        created_at TEXT NOT NULL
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
INSERT INTO "container_revisions" VALUES('8bba933e-dbbe-4e19-9168-82b8da849cc8',1,'Later project','Retained project','project','legacy:owner','2026-09-22T14:00:00.000Z','container:fixture');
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
INSERT INTO "content_items" VALUES('87ef915e-06fc-4d13-8f50-4c66b724ce74','Renamed note','2026-09-21T10:00:00.000Z','2026-09-22T13:00:00.000Z','note',2,'{"editor":{"formatVersion":1,"document":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"First line"}]}]}}}');
INSERT INTO "content_items" VALUES('a91fc68e-bd27-4f55-915b-598f4f92aa17','Future note','2026-09-21T10:00:00.000Z','2026-09-21T10:00:00.000Z','note',9,'{ "future": [1,2] }');
INSERT INTO "content_items" VALUES('196d4838-0e04-4de1-9811-42e96b5107e8','Project','2026-09-21T10:00:00.000Z','2026-09-21T10:00:00.000Z','project',1,'{}');
INSERT INTO "content_items" VALUES('8bba933e-dbbe-4e19-9168-82b8da849cc8','Later project','2026-09-22T14:00:00.000Z','2026-09-22T14:00:00.000Z','project',1,'{"description":"Retained project"}');
CREATE TABLE item_links (
  source_id TEXT NOT NULL REFERENCES content_items(id),
  target_id TEXT NOT NULL REFERENCES content_items(id),
  PRIMARY KEY (source_id, target_id)
) STRICT;
INSERT INTO "item_links" VALUES('87ef915e-06fc-4d13-8f50-4c66b724ce74','a91fc68e-bd27-4f55-915b-598f4f92aa17');
CREATE TABLE item_memberships (
  container_id TEXT NOT NULL REFERENCES content_items(id),
  member_id TEXT NOT NULL REFERENCES content_items(id),
  CHECK (container_id <> member_id),
  PRIMARY KEY (container_id, member_id)
) STRICT;
INSERT INTO "item_memberships" VALUES('196d4838-0e04-4de1-9811-42e96b5107e8','87ef915e-06fc-4d13-8f50-4c66b724ce74');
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
INSERT INTO "membership_change_sets" VALUES('baseline:196d4838-0e04-4de1-9811-42e96b5107e8:87ef915e-06fc-4d13-8f50-4c66b724ce74','196d4838-0e04-4de1-9811-42e96b5107e8','87ef915e-06fc-4d13-8f50-4c66b724ce74','migration:v8','2026-09-21T10:00:00.000Z',0,1,1);
CREATE TABLE membership_heads (
        container_id TEXT NOT NULL REFERENCES content_items(id),
        member_id TEXT NOT NULL REFERENCES content_items(id),
        current_revision INTEGER NOT NULL CHECK (current_revision >= 1),
        attached INTEGER NOT NULL CHECK (attached IN (0, 1)),
        PRIMARY KEY (container_id, member_id)
      ) STRICT;
INSERT INTO "membership_heads" VALUES('196d4838-0e04-4de1-9811-42e96b5107e8','87ef915e-06fc-4d13-8f50-4c66b724ce74',1,1);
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
CREATE TABLE membership_receipts (
        actor TEXT NOT NULL CHECK (length(actor) > 0),
        idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) > 0),
        fingerprint TEXT NOT NULL CHECK (length(fingerprint) > 0),
        result_json TEXT NOT NULL CHECK (
          json_valid(result_json) AND json_type(result_json) = 'object'
        ),
        PRIMARY KEY (actor, idempotency_key)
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
INSERT INTO "note_change_sets" VALUES('baseline:87ef915e-06fc-4d13-8f50-4c66b724ce74','87ef915e-06fc-4d13-8f50-4c66b724ce74','system:migration','2026-09-21T10:00:00.000Z',0,1);
INSERT INTO "note_change_sets" VALUES('note:save','87ef915e-06fc-4d13-8f50-4c66b724ce74','local:owner','2026-09-22T13:00:00.000Z',1,2);
CREATE TABLE note_heads (
  item_id TEXT PRIMARY KEY REFERENCES content_items(id),
  current_revision INTEGER NOT NULL CHECK (current_revision >= 1)
) STRICT;
INSERT INTO "note_heads" VALUES('87ef915e-06fc-4d13-8f50-4c66b724ce74',2);
CREATE TABLE note_outbox (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id TEXT NOT NULL REFERENCES content_items(id),
  revision INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (item_id, revision) REFERENCES note_revisions(item_id, revision)
) STRICT;
INSERT INTO "note_outbox" VALUES(1,'87ef915e-06fc-4d13-8f50-4c66b724ce74',1,'2026-09-21T10:00:00.000Z');
INSERT INTO "note_outbox" VALUES(2,'87ef915e-06fc-4d13-8f50-4c66b724ce74',2,'2026-09-22T13:00:00.000Z');
CREATE TABLE note_receipts (
  actor TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  result_json TEXT NOT NULL CHECK (json_valid(result_json)),
  PRIMARY KEY (actor, idempotency_key)
) STRICT;
INSERT INTO "note_receipts" VALUES('local:owner','note-key','note-fingerprint','{"status":"saved","itemId":"87ef915e-06fc-4d13-8f50-4c66b724ce74","revision":1,"sequence":1}');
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
INSERT INTO "note_revisions" VALUES('87ef915e-06fc-4d13-8f50-4c66b724ce74',1,'Old note','{"editor":{"formatVersion":1,"document":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"First line"}]}]}}}','system:migration','2026-09-21T10:00:00.000Z','baseline:87ef915e-06fc-4d13-8f50-4c66b724ce74');
INSERT INTO "note_revisions" VALUES('87ef915e-06fc-4d13-8f50-4c66b724ce74',2,'Renamed note','{"editor":{"formatVersion":1,"document":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"First line"}]}]}}}','local:owner','2026-09-22T13:00:00.000Z','note:save');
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
INSERT INTO "resource_change_sets" VALUES('resource:create','13f480d2-e6dd-4c81-b178-3a0f76e576c9','local:owner','2026-09-22T10:00:00.000Z',0,1);
INSERT INTO "resource_change_sets" VALUES('resource:replace','13f480d2-e6dd-4c81-b178-3a0f76e576c9','local:owner','2026-09-22T11:00:00.000Z',1,2);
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
INSERT INTO "resource_import_intents" VALUES('local:owner','pending-key','pending-fingerprint','e42853d3-6c10-4af1-bc14-14c7830923b3','pending-stage',NULL,NULL,'pending.png','image/png','2026-09-22T12:00:00.000Z');
CREATE TABLE resource_objects (
        hash TEXT PRIMARY KEY NOT NULL CHECK (
          length(hash) = 64 AND hash NOT GLOB '*[^0-9a-f]*'
        ),
        byte_length INTEGER NOT NULL CHECK (byte_length >= 0),
        created_at TEXT NOT NULL,
        UNIQUE (hash, byte_length)
      ) STRICT;
INSERT INTO "resource_objects" VALUES('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',4,'2026-09-22T10:00:00.000Z');
INSERT INTO "resource_objects" VALUES('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',5,'2026-09-22T11:00:00.000Z');
CREATE TABLE resource_outbox (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        resource_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (resource_id, revision)
          REFERENCES resource_revisions(resource_id, revision)
      ) STRICT;
INSERT INTO "resource_outbox" VALUES(1,'13f480d2-e6dd-4c81-b178-3a0f76e576c9',1,'2026-09-22T10:00:00.000Z');
INSERT INTO "resource_outbox" VALUES(2,'13f480d2-e6dd-4c81-b178-3a0f76e576c9',2,'2026-09-22T11:00:00.000Z');
CREATE TABLE resource_receipts (
        actor TEXT NOT NULL CHECK (length(actor) > 0),
        idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) > 0),
        fingerprint TEXT NOT NULL CHECK (length(fingerprint) > 0),
        result_json TEXT NOT NULL CHECK (
          json_valid(result_json) AND json_type(result_json) = 'object'
        ),
        PRIMARY KEY (actor, idempotency_key)
      ) STRICT;
INSERT INTO "resource_receipts" VALUES('local:owner','resource-key','resource-fingerprint','{"status":"imported","resource":{"id":"13f480d2-e6dd-4c81-b178-3a0f76e576c9"},"sequence":2}');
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
INSERT INTO "resource_revisions" VALUES('13f480d2-e6dd-4c81-b178-3a0f76e576c9',1,'image.png','image/png','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',4,'local:owner','2026-09-22T10:00:00.000Z','resource:create');
INSERT INTO "resource_revisions" VALUES('13f480d2-e6dd-4c81-b178-3a0f76e576c9',2,'new-image.png','image/png','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',5,'local:owner','2026-09-22T11:00:00.000Z','resource:replace');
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
INSERT INTO "resources" VALUES('13f480d2-e6dd-4c81-b178-3a0f76e576c9','new-image.png','image/png','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',5,'2026-09-22T10:00:00.000Z','2026-09-22T11:00:00.000Z',2);
CREATE TRIGGER content_identity_is_immutable
  BEFORE UPDATE OF id ON content_items WHEN NEW.id <> OLD.id
  BEGIN SELECT RAISE(ABORT, 'Content item identity is immutable'); END;
CREATE INDEX item_links_reverse ON item_links(target_id, source_id);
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
CREATE TRIGGER resource_object_metadata_is_immutable
        BEFORE UPDATE ON resource_objects
        BEGIN SELECT RAISE(ABORT, 'Resource object metadata is immutable'); END;
CREATE INDEX resources_object ON resources(hash);
CREATE TRIGGER resource_identity_is_immutable
        BEFORE UPDATE OF id ON resources WHEN NEW.id <> OLD.id
        BEGIN SELECT RAISE(ABORT, 'Resource identity is immutable'); END;
CREATE INDEX resource_revisions_object ON resource_revisions(hash);
CREATE TRIGGER resource_revision_is_immutable
        BEFORE UPDATE ON resource_revisions
        BEGIN SELECT RAISE(ABORT, 'Resource revision is immutable'); END;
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
CREATE TRIGGER lifecycle_revision_update_rejected BEFORE UPDATE ON container_lifecycle_revisions
        BEGIN SELECT RAISE(ABORT, 'Container lifecycle revision is immutable'); END;
CREATE TRIGGER lifecycle_revision_delete_rejected BEFORE DELETE ON container_lifecycle_revisions
        BEGIN SELECT RAISE(ABORT, 'Container lifecycle revision is immutable'); END;
CREATE TRIGGER lifecycle_revision_replace_rejected BEFORE INSERT ON container_lifecycle_revisions
        WHEN EXISTS (SELECT 1 FROM container_lifecycle_revisions WHERE
          (item_id=NEW.item_id AND revision=NEW.revision) OR change_set_id=NEW.change_set_id)
        BEGIN SELECT RAISE(ABORT, 'Container lifecycle revision is immutable'); END;
CREATE TRIGGER lifecycle_change_set_replace_rejected BEFORE INSERT ON container_lifecycle_change_sets
        WHEN EXISTS (SELECT 1 FROM container_lifecycle_change_sets WHERE
          id=NEW.id OR (item_id=NEW.item_id AND accepted_revision=NEW.accepted_revision))
        BEGIN SELECT RAISE(ABORT, 'Container lifecycle change set is immutable'); END;
CREATE TRIGGER lifecycle_change_set_update_rejected BEFORE UPDATE ON container_lifecycle_change_sets
        BEGIN SELECT RAISE(ABORT, 'Container lifecycle change set is immutable'); END;
CREATE TRIGGER lifecycle_change_set_delete_rejected BEFORE DELETE ON container_lifecycle_change_sets
        BEGIN SELECT RAISE(ABORT, 'Container lifecycle change set is immutable'); END;
DELETE FROM "sqlite_sequence";
INSERT INTO "sqlite_sequence" VALUES('resource_outbox',2);
INSERT INTO "sqlite_sequence" VALUES('note_outbox',2);
COMMIT;
PRAGMA foreign_keys = ON;
