# Released primary-store fixture

`version-1.sql` preserves the metadata format released by #16 at
`c562a583c55e8cee3bf988a33c554b8061cb5664`, with independently written synthetic
retained content. Tests materialize it in a real temporary SQLite file. This
fixture is intentionally independent of current constructors/migrations and must
remain unchanged when new schema versions are added. Its content table is test
data, not an adopted product feature schema.
