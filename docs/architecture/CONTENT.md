# Content identity and typed records (#19 / #20 / #25)

The public contract is `src/service/modules/content/index.ts`. Content owns item
IDs, common navigation fields, versioned payload envelopes, validation, and the
`ContentReader` persistence port. Its domain imports no runtime/framework modules.
Infrastructure supplies cryptographic UUIDv4 generation and a session-bound
SQLite reader through `modules/content/infrastructure/index.ts`; only service
composition/infrastructure may import that entrypoint. Other feature modules
consume the content contract, never internal files. Automated negative and
positive boundary fixtures enforce these paths.

## Identity and durable links

An `ItemId` is a branded canonical lowercase UUIDv4. Allocation takes no item
metadata and uses Node's cryptographic UUID generator in infrastructure. SQLite
checks the exact shape and uniqueness; a trigger rejects identity changes.
Equal titles are valid. `ariadne:item:<id>` is the complete version 1 link encoding:
no title, route, project, query or fragment participates. The strict decoder
rejects alternate encodings. This is stored link data, not an OS protocol handler
or a renderer route. Provider keys and future resource-object IDs remain separate
concepts; neither is assignable to the branded item type as a plain string.

## Fields and ownership

Every item has `id`, `title`, `createdAt`, `updatedAt`, `type`, `payloadVersion`, and
`payload`. Times use UTC ISO-8601 milliseconds. Titles may be empty; they are never
identity or uniqueness keys. Updated time cannot precede created time.

| Type       | Version 1 payload                                                | Current format owner | Later behavior owner                 |
| ---------- | ---------------------------------------------------------------- | -------------------- | ------------------------------------ |
| note       | v2 `{ editor: { formatVersion: 1, document } }`                  | Content              | Rich writing UI (#42)                |
| project    | `description: string`                                            | Content              | Projects and collections             |
| game       | `description: string`                                            | Content              | Game detail / catalog provenance     |
| task       | `description: string`, `status: open or done`                    | Content              | Tasks (#62)                          |
| media      | `description: string`, `mediaKind: image, audio, video or other` | Content              | Media and Resources                  |
| source     | `url: string`                                                    | Content              | Sources; richer capture remains Next |
| collection | `description: string`                                            | Content              | Projects and collections             |

All seven contracts are the discriminated `ContentItem` union and `Payloads`
exports; no speculative feature modules or generic registry are introduced.
A minimal source needs only a title, ordinary absolute HTTP(S) URL and the common
metadata. URLs are retained as provided, with credentials and whitespace rejected.
No fetch, capture, provider lookup, resource import, or lifecycle transition is
implied. Project membership is absent from identity and payloads; #21–#23 own the
actual relationships. Media records carry no invented resource references; #24
introduces those separately. Note documents are application-owned; the synthetic
editor sample alone does not persist content.

## Persistence, compatibility, and removal

Schema 3 appends `stable-typed-content` to the unchanged migration sequence. It
adds `content_items` with an immutable explicit primary key and JSON payload
object, without changing released data. Types and positive payload versions are
not constrained to the current union in SQL: a compatible newer writer may have
records this reader cannot understand. Typed reads return `ready`, `unsupported`,
or `invalid`. Both failures carry the exact raw envelope and payload JSON; reads
never repair, normalize, rewrite, or delete it. Encoding rejects unknown fields
and invalid known payloads before future persistence operations can use them.

Schema 4 appends `versioned-editor-documents`. Its single transaction converts
only version 1 note `{text}` payloads to version 2 note envelopes. Line breaks
become paragraph boundaries, including empty lines; plain-text extraction
reproduces the original text. An invalid v1 note aborts the entire upgrade,
leaving the old file and its pre-upgrade backup intact for repair and retry.
Future versions, other types and their raw JSON are untouched. The version 3
fixture is a prior-format database independent of the current migration code.
See [editor format](EDITOR-FORMAT.md) and
[the decision](../adr/0002-versioned-editor-document.md).

`ContentReader` is an internal persistence port, not a UI/agent authorization API.
There are no production content write methods, IPC handlers, HTTP/MCP routes, or
UI connections in this increment. #27/#28 must compose shared authorization,
revision/idempotency rules and atomic history using the existing store transaction
boundary before exposing writes. Test-only seeding is explicit SQL through that
store and does not become a second application API.

The v1 fixture remains unchanged; the v2 fixture independently records the
released metadata/ledger with synthetic retained data. Both upgrade to v4. Tests
exercise backup verification, failed migration rollback, same-file retry, and
recovery into a separate profile. Every later schema/payload change needs an
explicit version and retained prior fixture. Removing presentation must preserve
current records and retained history; no deletion/membership/resource retention
policy is introduced here. See [the decision](../adr/0001-content-identity-and-payloads.md).

## Acceptance evidence

`tests/content.test.ts` proves allocation uniqueness, nominal identity separation,
strict durable links, all seven payload round trips, minimal sources and raw-data
preservation on unsupported/invalid records. `tests/content-storage.test.ts`
proves real SQLite uniqueness/immutable-ID constraints, duplicate titles,
transaction rollback, rename plus a synthetic consuming membership table across
restart, unknown-record preservation, and v2 upgrade/failure/recovery. The
synthetic table demonstrates independence from organization; it is not a claim
that production membership features have shipped. Existing v1 migration tests
now assert the full v3 ledger and retain their failure scenarios. No screens or
keyboard/focus behavior change in this foundation increment.
