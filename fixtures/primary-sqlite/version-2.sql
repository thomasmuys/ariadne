-- Released #17/#18 format, transcribed independently of current migrations.
PRAGMA application_id = 1095911745;
PRAGMA user_version = 2;
CREATE TABLE ariadne_schema (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  version INTEGER NOT NULL CHECK (version >= 1)
) STRICT;
INSERT INTO ariadne_schema VALUES (1, 2);
CREATE TABLE ariadne_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL
) STRICT;
INSERT INTO ariadne_migrations VALUES (2, 'record-schema-migrations');
-- Synthetic preservation evidence, not a product content format.
CREATE TABLE retained_content (id TEXT PRIMARY KEY, body TEXT NOT NULL) STRICT;
INSERT INTO retained_content VALUES ('stable-two', 'retained version two content');
