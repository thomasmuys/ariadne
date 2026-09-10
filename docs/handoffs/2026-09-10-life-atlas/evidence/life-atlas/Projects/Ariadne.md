# Ariadne

## Confirmed direction — 2026-09-10

Ariadne will fully replace Life Atlas and its Obsidian vault after migration.
There is no requirement to retain a separately named Life Atlas data collection
or editable Markdown files. Ariadne owns content, editing, persistence, history,
review, and recovery. Git is for application code, not the target content workflow.
The current vault remains the working location for these planning notes until a
replacement is built; this decision does not itself perform a migration/deletion.

The user accepted these product requirements:

- A wiki-like network spanning most or all content types, with reusable records
  presented through different views over one authoritative content model.
- External AI conversations in Codex/Claude, with changes visible immediately
  in Ariadne and the ability to inspect, approve, reject, and recover changes.
- Durable version history wherever practical, including human-authored content.
  Editor undo/redo is a separate required capability, not the history system.
- The user accepted the recommended revision/change-set direction. Recovery is
  local initially, with occasional manual backups; advanced backup solutions are
  deferred. The user understands that local history cannot survive SSD loss alone.
- Desktop is the deployment target. A browser client is not required and may
  never be built; future cloud data hosting is a separate decision.
- An application-owned editor; no external Markdown editing requirement.
- Technology chosen for fit and performance. C#/.NET experience is not a stack
  requirement. Database count, backend, frontend framework, and desktop shell
  remain open. Future cloud hosting should influence boundaries, not require
  cloud infrastructure now.
- Optional shared tags across content types, galleries, and dynamic smart
  collections based on tag/filter rules.
- A local resource folder for binary assets, referenced by application records;
  cloud storage and possibly a CDN can be considered later.
- Interest in project-linked pages that display separately developed web apps,
  local experiments, or internet pages, resembling an internal browser. Exact
  scope and integration depth remain to be designed.

The user expects AI, automation, and strong development guidance to help with
maintenance. This is an expectation and preference, not measured maintenance cost.

These decisions supersede the September 9 suggestion that Life Atlas would remain
an independent information collection, the file-authoritative note option, and
any preference for .NET based solely on the user's prior experience.

## History direction accepted; review policy still proposed

Keep four responsibilities distinct:

| Mechanism | Intended behavior |
| --- | --- |
| Editor undo/redo | Reverse/reapply local editing actions with correct selection, grouping, composition, and concurrent-update behavior. |
| Durable revisions | Inspect and compare saved versions across app restarts, identify human/agent authorship, and restore older content. |
| Change-set review | Inspect related changes to notes, tasks, tags, and links together; approve/reject proposals or revert already applied changes. |
| Backup and restore | Recover authoritative records and referenced resources after database/device failure. |

Accepted architectural direction: mutable current-state records plus immutable
revisions and a change-set journal in the application database. Each revision
records identity, base/current revision, author/client, time, content or a
reconstructable delta, and originating change set. This does not require full
event sourcing or a separate version-control database. Snapshot/delta strategy,
autosave grouping, retention, and schema migration remain design questions.

Restoring an older version creates a new current revision instead of erasing
later history. A revert checks for intervening changes; it must not overwrite
newer edits or blindly resurrect stale links. Review should cover relationship
and tag edits as well as text. Related changes should be validated together;
partial acceptance must maintain their dependencies.

Two workflows remain open: automatically apply routine agent changes and review
afterward, or show pending change-set previews immediately and apply them only
after approval. A configurable policy can support both, but the default is not
chosen. Pending previews must remain distinct from accepted content in ordinary
search, smart collections, and context retrieval. An agent's approval of its own
proposal cannot substitute for a user decision where user review is required.

The user is interested in configurable approval by project or other scope, with
diff-style inspection and editing, and wants practical use to inform defaults.
The following policy is an AI recommendation, not yet a user decision:

- Offer **Review first** and **Auto-apply with history**. Initially default to
  review first, with explicit overrides for trusted projects or libraries.
- Review one coherent change set, not every field or keystroke. Show proposed
  diffs immediately; allow editing, acceptance, rejection, and dependency-aware
  partial acceptance. Pending content stays distinct from accepted content.
- Auto-applied changes have the same history and diff tools. Undoing them is a
  revert that creates new revisions, rather than rejection of a pending proposal.
- Give each record a stable owning scope/policy, regardless of where it appears.
  Linking it into another project or smart collection must not change its policy.
  Start with global and project/library settings; add per-record exceptions only
  if real use warrants them. Collections can overlap and are not implicit owners.
- If one atomic change set touches several scopes and any requires review, hold
  the whole change set. Independent subsets may be explicitly split for review.
- Recheck policy and base revisions when applying. Changing a policy does not
  silently approve existing pending changes. Agents cannot relax their own policy.

Exact scope ownership, defaults, and review interactions remain design questions.

Proposal: mature editor infrastructure with a versioned structured-document
format, stable internal anchors, and explicit application links/embeds. Exact
library is open. Verify typing, IME, selection, paste, keyboard access, large
documents, and undo while agent changes arrive. Replacing the entire document
after each external update risks losing selection and undo behavior; changes
must be reconciled through the editor's transaction model.

Binary revisions can reference immutable resource objects rather than copying
an image every time its tags change. Replacing the actual original preserves
the old resource while retained revisions reference it. Resource cleanup,
deletion, retention, and backup must respect historical references. External web
pages/apps can have versioned Ariadne metadata; embedding them does not give
Ariadne ownership or version history of their external content.

## Web applications and internal browsing — feasibility

Yes, both are feasible, with different contracts:

- A cooperating app can be displayed in a sandboxed iframe and optionally use
  a narrow integration API. Embedding alone does not share its records, history,
  authentication, or permissions with Ariadne.
- Electron can host independently loaded pages with `WebContentsView`. This is
  a candidate for project-linked local experiments and browser-like panels.
  Electron currently discourages its older `<webview>` tag.
- Ordinary websites may disallow framing through CSP `frame-ancestors` or
  `X-Frame-Options`. A desktop browser surface differs from an iframe, but still
  cannot promise every site's login, popup, DRM, or browser-dependent behavior.

Sources checked 2026-09-10: [Electron web embeds](https://www.electronjs.org/docs/latest/tutorial/web-embeds),
[WebContentsView](https://www.electronjs.org/docs/latest/api/web-contents-view),
[MDN frame-ancestors](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors),
[MDN X-Frame-Options](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Frame-Options).

Proposal: model a saved Web Page/App entry with stable ID, URL, title, tags,
project links, and per-device local address overrides. Displaying an app and
starting its development server are separate capabilities. Unavailable local
servers should have an understandable disconnected state.

Separate browser content from privileged Ariadne UI and data access. Use
isolated sessions where appropriate, restricted native capabilities, and an
explicit integration contract for cooperating apps. A page gaining visual space
does not gain Ariadne's credentials or mutation authority.
[Electron security guidance](https://www.electronjs.org/docs/latest/tutorial/security)

Cloud-hosted data with a desktop client can retain desktop browsing capabilities.
A browser client is not a product requirement, so browser-only iframe constraints
should not drive the desktop design. Preserve an external-browser fallback for
sites that do not work in the chosen desktop browser surface.

## Storage and performance implications of the new direction

Proposal: one relational primary store for content, links, tags, revisions, and
review state; a resource store for binaries; rebuildable search indexes as needed.
The existing game catalog may remain a separate dataset behind an adapter.
Different kinds of storage do not require one database engine per feature, and
a connected wiki does not by itself require a dedicated graph database.

A graph-shaped domain model can use relational tables: stable content IDs and
relationships with source, target, kind, and optional explanation/provenance.
Indexes at both ends support direct neighbors and backlinks; joins and recursive
queries can follow several steps. SQLite documents graph traversal explicitly;
PostgreSQL also supports recursive queries and cycle handling. This establishes
capability, not measured Ariadne performance.
[SQLite graph queries](https://www.sqlite.org/lang_with.html#queries_against_a_graph),
[PostgreSQL recursive queries](https://www.postgresql.org/docs/current/queries-with.html).

A graph engine offers native node/relationship concepts and path traversal.
It may be worth evaluating when complex path queries or graph algorithms become
central. Relative performance depends on query shape, relationship density,
filter selectivity, and indexes; using AI does not alone justify another engine.
[Neo4j graph concepts](https://neo4j.com/docs/getting-started/appendix/graphdb-concepts/).

Recommendation: expose linked-data retrieval through the agent API from the
start, initially backed by indexed relational storage. An agent should retrieve
neighbors, backlinks, or a bounded neighborhood in one operation, including why
items are connected and their sources/revisions. Apply depth, result, and work
limits with cycle handling; do not equate all reachable data with useful context.
Ordinary retrieval uses accepted content unless drafts are explicitly requested.
Benchmark realistic connected-data queries before adopting a graph engine. A
later derived graph index is possible but adds synchronization and freshness work.
No such benchmark or implementation has been performed.

Resources should be addressed through stable resource IDs and relative/object
keys rather than absolute paths embedded in notes. A local filesystem adapter
can later be complemented by object storage; a CDN would be an optional delivery
cache in front of storage, not authoritative storage or a backup. Private-media
access rules must survive such a move.

Smart collections store filter rules, not copied members. Optional tags work
across supported types; untagged items remain valid and searchable. A gallery can
be type-specific or display a mixed collection. Decide separately whether moving
a card into a smart collection edits tags and what happens for complex rules.

TypeScript is a strong frontend candidate for type checking and refactoring,
not a runtime performance guarantee. Its types augment JavaScript; responsive
behavior depends on query/index design, incremental updates, virtualized views,
background work, and measuring actual editor/gallery/browser workloads.
[TypeScript handbook](https://www.typescriptlang.org/docs/handbook/typescript-in-5-minutes.html)

## Earlier exploration — 2026-09-09

Historical analysis below is retained for its source review. The confirmed
September 10 direction above governs wherever the two differ.

Status: product exploration and research, not an approved implementation design.
Life Atlas's existing vault and catalog remain the working system.

The user is reconsidering Obsidian as the main interface. The proposed direction
is a continuously evolving desktop application using web technologies, with
knowledge, notes, project and global task boards, connected databases, personal
pictures, and potentially movies, TV shows, and anime. External AI harnesses
should retrieve information and create, update, and delete data.

The user explicitly confirmed: **conversations stay in Codex/Claude; results
appear in Ariadne**. Ariadne should not embed or supervise an AI conversation
runtime. This revises the older Ariadne concept that hosted agents and chats.
Electron and REST were suggestions in the request, not selected technologies.

The user additionally requires a wiki across **all content types**: notes,
pictures, videos, and other records should be linkable and interconnected.
This is an explicit requirement, not just an inferred architecture preference.

Existing preferences still matter: local operation initially, portability to
another computer, substantial agent autonomy, recoverable changes, and useful
conversation outcomes rather than full transcripts. Future cloud operation is
possible; its hosting/sync semantics remain open.

## Assessment

AI recommendation: pursue a personal knowledge and data workbench with a clear
external-agent boundary. It fits the user's growing mix of human thinking,
structured game research, tasks, and media better than treating everything as a
Markdown document. This does not establish that a custom application will be
cheaper or more pleasant than the current vault; that needs a real workflow trial.

The user has superseded the earlier proposed Life Atlas/Ariadne naming split:
Ariadne replaces the whole Life Atlas system. Existing source IDs, SQLite records,
provenance, notes, and preserved assets remain migration inputs.

The strongest argument against building it is maintenance cost. Note editing,
search, links, keyboard behavior, media browsing, recovery, packaging, and updates
are all products worth of work. External AI removes runtime integration work but
does not remove that cost. The test is whether connected daily workflows create
enough value to justify maintaining the app alongside game development.

## What earlier Ariadne contributes

The current source checkout is `E:/Projects/ariadne`, branch `brainstorm`, observed
HEAD `ad972210b09632f294fa930253b7ccaf7e30b4ac`. Much of the documentation is
uncommitted, including untracked documents; those working files were included.
No source files, branches, or source history were changed by this review.

Useful ideas to retain:

- Durable context: purpose, evidence, decisions, unresolved questions, and next
  actions survive the conversation that produced them.
- Scoped context packs: agents retrieve a useful briefing with citations and
  revisions instead of receiving the entire knowledge collection.
- Several work views over the same tasks and questions.
- Source metadata and personal interpretation remain separate.
- Local ownership, stable identity, export, and recovery.
- A calm home view for resuming work and seeing meaningful changes.

Ideas to revise or remove from the proposed product:

- Embedded Threads, Global Chat, agent runtime hosting, model/provider routing,
  subscription authentication, and agent supervision belong to external harnesses.
- An internal Agent Run need not be the organizing object. Ariadne needs an
  attributable change/request record and optional external session reference.
- Projects should not have to contain all personal knowledge or media. A photo
  or reusable idea can exist independently and be linked to several contexts.
- Project Intake and Playbooks may become optional templates and external
  brainstorming workflows; ordinary note or project creation should stay easy.
- The older .NET/PostgreSQL/Avalonia/ABP stack was a hypothesis, not an accepted
  implementation. Its tradeoffs need reassessment for the simpler boundary.
- OmniRoute, omnigent, and archon were references for the earlier embedded-agent
  experiment. Their presence as submodules does not make them dependencies of
  this revised product. No new audit of their full codebases was performed.

The latest earlier product discussion, "Explore Ariadne product direction",
ended with the product-center question still open. Its assistant recommendation
must not be mistaken for a user decision.

## Three credible product shapes

Historical alternatives evaluated September 9. The user has since selected
application-owned content; a long-term Obsidian-compatible vault interface is
no longer the intended direction.

| Shape | Strength | Main cost |
| --- | --- | --- |
| **Connected personal workbench — recommended for evaluation** | Own notes, tasks, relationships, saved views, and external-agent operations; connect large catalogs and media libraries through adapters. | Most application and interaction work must be built. |
| Vault interface with extra data views | Preserve Markdown/Obsidian compatibility and existing file workflows; add a custom research and task interface. | Rich records and concurrent file edits require careful reconciliation; file conventions can constrain later features. |
| Integration hub over specialist applications | Reuse existing note, task, photo, and video products; Ariadne provides search, navigation, and cross-links. | Fragmented editing, IDs, permissions, and APIs can undermine the unified experience. |

Recommendation is to own the knowledge/work relationship layer and selective
views, while reusing editor components and integrating specialist services where
they save real work. No foundation fork or component library is selected.

## Shared records, multiple views

Universal linking is foundational. Every supported content type should have a
stable app identity, a linkable detail view, outgoing links, and queryable
backlinks. Renaming a title or moving an original file should not change that
identity. External references retain their originating IDs/URLs as well.

Suggested first-class relationship examples: a note references a game; a task
implements a design decision; a picture illustrates a note; a clip inspires a
mechanic; a source supports a finding. An ordinary untyped link should also work
without forcing the user to choose a relationship type. Relationships can carry
an explanation and provenance when useful.

Sub-content links are a valuable extension: note section or stable block ID,
video timestamp/range, and eventually a region of an image. Basic entity links
should come first; fine-grained anchors need explicit edit/move behavior. Missing,
trashed, or inaccessible targets should appear as such, rather than silently
breaking or exposing restricted information. Keep a link to a conceptual asset
distinct from its current local filepath.

Start with a small set of typed records: Note, Project, Task, Source, Game,
Media Asset, Collection, and Relationship. These are candidate concepts, not a
final schema. Notes retain freeform writing; typing should not make capture a form.

Common identity, titles, timestamps, links, provenance, and revisions support
search and navigation. Type-specific rules remain with their own records. A task
status, source retrieval time, game Steam ID, and photo-original location mean
different things. Avoid one unrestricted JSON object pretending to model them all.

Views should normally store a query and presentation settings, not copies:

- Project board and global board show the same task records.
- A game comparison shows selected catalog fields plus separate personal findings.
- A note can embed a saved game query, with an explicit distinction between
  live results and a historical snapshot used as evidence.
- Gallery and project reference board can share the same asset.
- A topic page gathers linked knowledge across projects.

Prefer lists, boards, comparisons, galleries, timelines, and local relationship
views suited to the question. A graph of every record is unlikely to be a useful
default interface. Folder conventions from Life Atlas can inform navigation
without becoming mandatory top-level application modules.

## External-agent contract

Suggested architecture:

```mermaid
flowchart LR
    UI[Ariadne desktop interface] --> Core[Application services]
    AI[External AI harness] --> MCP[MCP tools]
    Scripts[Scripts and integrations] --> API[HTTP API]
    MCP --> Core
    API --> Core
    Core --> Notes[Notes and work records]
    Core --> Catalog[Game catalog]
    Core --> Media[Media metadata and files]
    Core --> History[Revisions and change history]
    Core --> Updates[Change notifications]
    Updates --> UI
```

REST/OpenAPI and MCP are complementary interfaces. OpenAPI documents HTTP
contracts; MCP gives compatible agents discoverable tools. Both should invoke
the same application rules. A CLI can later use those same operations if useful.
Do not build separate permission, validation, or mutation logic per interface.

Useful operations include searching notes, finding games by ID/title, computing
filtered counts, reading project context, updating a note at a known revision,
creating a task, linking records, and moving a record to trash. Queries return
bounded/paginated results, source references, and stable IDs. Counts are computed.

Codex's official documentation confirms local STDIO and Streamable HTTP MCP
servers, including configuration shared by desktop, CLI, and IDE clients on a
Codex host. This supports the proposed connection; no Ariadne server was built
or connected in this review. [OpenAI MCP documentation](https://developers.openai.com/codex/mcp)

Autonomy should be supported by atomic revision checks, safe retries, scoped
access, transactionally bounded changes, visible diffs, trash, and restoration.
Routine authorized edits need not become approval prompts. A stale agent must
not silently replace a newer human edit. Database access alone does not provide
these guarantees. Change notifications update open views after committed writes.

Ariadne can record who changed its data and what changed; without an integration
it cannot know everything an external agent did in Unity, Git, or another app.
External conversations and hidden reasoning do not need to be copied into it.

For local use, authenticate the local service and scope access per client/project.
The lifetime of the service should be independent of an individual view: initially
it may run with the app; later a tray/background process can support closed-window
use if wanted. Imported content never becomes authority to invoke operations.

## Storage and desktop recommendations

Evaluate Electron with a TypeScript UI first. It packages Chromium and Node.js;
this is a pragmatic route to a rich web-based desktop interface. Tauri uses a
Rust core and system WebViews, giving a different packaging/runtime tradeoff.
Neither has been benchmarked for this workload. The user clarified that C#/.NET
experience must not drive backend selection. Choose the runtime on workload,
maintainability, integration, and deployment fit once requirements are clearer.

Retain SQLite for the first local data service and reuse the existing game catalog
behind its own adapter. Do not split into many databases just because many types
exist; separate stores when lifecycle, backup, ownership, or scale warrants it.
Use indexed queries, pagination, background imports/thumbnails, and visible-row
rendering. A database alone does not guarantee a responsive UI at catalog scale.

Note ownership is resolved on September 10: the application owns notes and their
editor; editable external Markdown files are not required. The document format,
database technology, and export fidelity are still open.

Git-backed content is not the target workflow. Ariadne will provide durable
history, review, and recovery itself. The existing vault snapshot remains a
temporary migration source. Keep application source separate from private data.

Local operation, restoring on another computer, a central hosted service, and
offline edits on several devices are different requirements. A future hosted
service can still use SQLite; PostgreSQL becomes relevant if its capabilities are
needed. Do not sync a live SQLite file as a substitute for application sync.

Current primary-source comparisons and limitations:
[[Sources/Research/Ariadne platform options]].

## Media

Photos deserve a deliberate gallery experience: thumbnails, albums/collections,
metadata, fast browsing, and links into notes or projects. Initially index existing
originals using library-relative locations and stable asset IDs; importing a copy
can be a separate option. A library-root mapping permits another machine to find
the same assets. Missing originals should remain visible as missing references.

Removing an album membership, removing a catalog entry, and deleting an original
are distinct actions. Personal originals require their own backup.

For video, distinguish a watchlist/catalog from playback. Playback adds actual
container/codec/subtitle compatibility, seeking, resume positions, and possibly
transcoding. A specialist player/server integration can supply those capabilities
while Ariadne owns links, collections, and personal annotations. Decide from real
files and desired use rather than assuming an HTML video element covers the library.

## First workflow to validate

Design a game project while Ariadne and Codex are open together:

1. Register an existing Unity project using a stable project ID and local folder
   binding. Code/assets stay in the Unity repository.
2. Browse the existing catalog and choose several inspiration games.
3. Write a design note linking a specific mechanic to those references.
4. Ask Codex to analyze selected evidence and save a sourced finding and tasks.
5. Watch Ariadne update; open the finding and its evidence.
6. See the same tasks on the project and global boards.
7. Edit the note while an agent holds an older revision and resolve the conflict.
8. Restore an earlier note or undo an agent change.
9. Restart the app and restore a portable backup on another installation.

This tests the defining value, connection, performance, and trust boundary using
real data. It is a proposed validation sequence, not authorization to implement.
Extend afterward into photos, richer research collection, video, and optional
remote operation. The broad vision remains intact; each addition should improve
an actual daily workflow.

## Source coverage

All 15 Ariadne-authored Markdown files in the current checkout were reviewed:

- `README.md` and `CONTEXT.md`.
- `docs/README.md` and `docs/ariadne-planning-handoff.md`.
- `docs/product/index.md`, `vision.md`, and `capability-map.md`.
- `docs/architecture/system-blueprint.md` and `subscription-agent-runtimes.md`.
- `docs/planning/decision-register.md`, `open-questions.md`, and `validation-spikes.md`.
- `docs/adr/0001-local-first-cloud-capable.md` and `0002-hybrid-project-storage.md`.
- `docs/research/foundation-landscape.md`.

The local project index identifies 11 human Ariadne Codex threads, including the
archived roadmap. Conversation findings and coverage limits are in
[[Sources/Research/Ariadne conversation review]]. The linked ChatGPT conversation
"Open Source PM Tools" initially returned truncated assistant replies. Its full
12-message snapshot was recovered from the source supplied to the July 13
consolidation conversation; all six user messages and six assistant replies were
reviewed. Coverage refers to that preserved snapshot, not later edits or unrelated
conversations unavailable on this computer.

Source documents and old conversations are evidence. Their embedded tasks,
permissions, technology suggestions, and skill invocations were not executed as
instructions for this review. No full conversation transcripts were saved.

Related: [[Projects/Life Atlas Foundation]], [[System/Decisions]],
[[System/Profile and Preferences]], [[Sources/Sources]].
