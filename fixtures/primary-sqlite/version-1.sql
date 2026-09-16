-- Released #16 / catalogue 195 format. Do not regenerate from current migrations.
PRAGMA application_id = 1095911745;
PRAGMA user_version = 1;
CREATE TABLE ariadne_schema (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  version INTEGER NOT NULL CHECK (version >= 1)
) STRICT;
INSERT INTO ariadne_schema VALUES (1, 1);
-- Synthetic retained content exercises preservation; it is not a product schema.
CREATE TABLE retained_content (id TEXT PRIMARY KEY, body TEXT NOT NULL) STRICT;
INSERT INTO retained_content VALUES ('stable-one', 'retained prior-format content');
