-- Released #19/#20 format, transcribed independently of current migrations.
PRAGMA application_id = 1095911745;
PRAGMA user_version = 3;
CREATE TABLE ariadne_schema (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  version INTEGER NOT NULL CHECK (version >= 1)
) STRICT;
INSERT INTO ariadne_schema VALUES (1, 3);
CREATE TABLE ariadne_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL
) STRICT;
INSERT INTO ariadne_migrations VALUES (2, 'record-schema-migrations');
INSERT INTO ariadne_migrations VALUES (3, 'stable-typed-content');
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
  'note', 1, '{"text":"First line\nSecond line 😀"}'
);
INSERT INTO content_items VALUES (
  'a91fc68e-bd27-4f55-915b-598f4f92aa17', 'Future note',
  '2026-09-21T10:00:00.000Z', '2026-09-21T10:00:00.000Z',
  'note', 9, '{ "future": [1,2] }'
);
INSERT INTO content_items VALUES (
  'bd351285-e8a5-4aa6-924b-516389f78d2d', 'Source',
  '2026-09-21T10:00:00.000Z', '2026-09-21T10:00:00.000Z',
  'source', 1, '{ "url": "https://example.org" }'
);
