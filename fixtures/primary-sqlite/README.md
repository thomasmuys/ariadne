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

`version-6.sql` freezes the format before managed resources. It includes
synthetic notes, a link, and a project membership. Resource migration tests
materialize it independently of the current migration code, verify a retained
version-6 backup, and exercise rollback and same-file retry after an injected
version-7 failure. Existing fixture files remain unchanged.

`version-8.sql` freezes the released append-only history format before
container and membership history. It retains the synthetic project membership,
note and resource revisions, receipts, outbox rows, and pending import intent.
Membership migration tests materialize this SQL independently of the current
migration code, verify the original in the pre-upgrade backup, and exercise
rollback and retry after an injected version-9 failure. This fixture must
remain unchanged when future schemas are added.

`version-9.sql` freezes the container and membership format before recoverable
project deletion. Lifecycle migration tests materialize it independently of the
current migration code, verify a retained version-9 backup, and exercise
rollback and same-file retry after an injected version-10 failure.
