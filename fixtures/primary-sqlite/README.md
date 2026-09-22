# Released primary-store fixture

`version-1.sql` preserves the metadata format released by #16 at
`c562a583c55e8cee3bf988a33c554b8061cb5664`, with independently written synthetic
retained content. Tests materialize it in a real temporary SQLite file. This
fixture is intentionally independent of current constructors/migrations and must
remain unchanged when new schema versions are added. Its content table is test
data, not an adopted product feature schema.

`version-2.sql` preserves the metadata and migration ledger released by #17/#18
(at accepted #18 head `7cf68090a840481744e5aab521ebaf47e47326cf`), with
independently written synthetic retained content. It must also remain unchanged
when subsequent schemas are added. Content tests exercise the v2-to-v3 upgrade,
failed migration rollback and recovery from its backup into a separate profile.
