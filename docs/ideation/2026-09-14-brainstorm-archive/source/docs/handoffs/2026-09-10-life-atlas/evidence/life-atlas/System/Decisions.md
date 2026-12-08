# Decisions

## 2026-09-10 — Ariadne replacement direction

The user explicitly intends Ariadne to replace Life Atlas and the Obsidian vault
in full after migration. This is the target product direction; no replacement
implementation, content migration, or source retirement has occurred yet.

- Ariadne owns content, its editor, persistent history, review, and recovery.
  External Markdown editing is unnecessary. Git remains for application code,
  not the eventual notes, media, or other-content workflow.
- Content forms a wiki-like network across types. One authoritative record may
  appear through multiple views. Tags are optional and shared across content
  types; smart collections dynamically select records using filters/tags.
- Conversations stay in Codex/Claude. External agents access and change data
  through supported application interfaces, with changes visible in Ariadne.
- Inspecting, approving/rejecting, and recovering changes are core requirements.
  Durable content versions and editor undo/redo are separate responsibilities.
  Whether ordinary AI changes apply immediately or await approval remains open.
- The user accepted the recommended local revision/change-set direction, with
  occasional manual backups for now. Advanced backup solutions are deferred.
  Configurable review by scope is under discussion; defaults remain proposals.
- Desktop is the target; a browser client is not required and may never exist.
  Hosting data in the cloud later does not imply a browser-based client.
- Choose technology for fit/performance, without treating C#/.NET experience as
  a requirement. Cloud hosting is a later possibility; exact stack remains open.
- The user wants to explore embedded web apps/local experiments and internet
  pages within Ariadne. Binary assets may use a local resources folder initially.

See [[Projects/Ariadne]] for the detailed requirements and explicitly labeled
design proposals. Earlier vault/Git decisions below describe the existing system
and migration history, rather than constraints on the future Ariadne product.

## 2026-09-09 — Approved migration implementation

The user approved [[System/Plans/2026-09-09 - Catalog migration proposal|the migration
proposal]]. Its concrete choices supersede the pending design points below:

Implementation and fresh-checkout verification are complete. The measured Git
snapshot workflow is adopted; see [[System/Migration Report]] for evidence.

- SQLite stores the bulk catalog; only relevant linked game/entity notes appear
  in Obsidian. Human notes, attachments, and dream-house explorations are copied
  into the approved folders. Original repositories and history remain intact.
- Use an ignored working database and a tracked consistent SQLite snapshot,
  subject to the proposal's measured Git-size check. Provide one setup command,
  explicit checkpoint/restore, and automatic local recovery copies on replacement.
- Begin with import, lookup, exact multi-tag counts, and reference-note generation.
  Review collection, semantic search, cloud hosting, and synchronization stay later.

Implementation choices and verification findings are recorded in
[[System/Migration Report]]. These technical choices do not establish new game
design or personal-life decisions. See [[System/Catalog Guide]] for daily use.

## 2026-09-08 — Life Atlas foundation (historical design discussion)

These decisions were agreed during foundation brainstorming and updated on
2026-09-09. The local vault foundation is established. Consolidation of external
material is still pending. After testing the large game vault, the user restored
the database direction for bulk data; SQLite had previously been accepted.

### Purpose and workflow

- Life Atlas is a continuously used personal wiki and Obsidian vault for ideas,
  projects, research, and knowledge across the user's life.
- The user prefers working with agents through Codex mode alongside Obsidian.
- Agents have substantial freedom to create, update, organize, and link notes.
  Changes should be visible and recoverable through coherent Git commits.
- Extract useful thoughts, findings, and decisions. Do not save conversation
  transcripts in the vault.
- Include lightweight tasks and priorities, without requiring a daily planning
  routine. Daily notes are optional.

### Local operation and portability

- Initially use Life Atlas locally on this computer. A checkout on another
  computer should support the same workflow once dependencies and data are
  restored. Cloud hosting and automatic cross-device synchronization are not
  current requirements.
- Use portable paths and documented, repeatable setup. Keep notes, database
  schema, and supporting tools in Git. The user prefers database data in Git too;
  snapshot or export mechanics have not been selected. Measure imported size
  before committing large data and preserve portable checkout as a requirement.
- Account explicitly for attachment transfer if any attachments are excluded
  from Git. Verify representative searches and note links on a fresh checkout.
- The user may consider hosting the whole system in the cloud later. Preserve
  portable data and stable identifiers without building cloud infrastructure now.
- This describes vault storage; it does not imply local AI inference.

### Approved vault structure

```text
Life Atlas/
  Home.md
  Inbox/
  Projects/
  Areas/
  Knowledge/
  Sources/
  Daily/
  Archive/
  System/
  Attachments/
```

- Home: entry point for active projects, interests, open questions, and tasks.
- Inbox: unfiled thoughts and material whose destination is unclear.
- Projects: work toward specific outcomes and its working notes.
- Areas: ongoing responsibilities and areas of attention.
- Knowledge: reusable ideas, explanations, topic maps, and relevant game notes.
- Sources: research material and source summaries linked to supporting evidence.
- Daily: optional dated notes; no mandatory daily entries or transcripts.
- Archive: inactive project and area material.
- System: templates, agent guidance, conventions, and change summaries.
- Attachments: supporting images, PDFs, and other files.

Notes have one canonical home and can link into multiple contexts. Rough ideas
may live directly where useful; no mandatory progression through note stages.

### Research data and game notes

- Use a local SQLite database for bulk game records and expanding research data.
  The user reported poor performance opening the 300,000-plus-note game vault
  on this computer and chose to return to the database approach. This is a user
  experience report, not a measured diagnosis of Obsidian's bottleneck.
- Keep linked Markdown game notes when a game is referenced or actively studied.
  Give each a stable ID connecting it to its database record. Preserve personal
  observations, research findings, and project links in the vault.
- Preserve the full source catalog during migration; moving bulk records into
  SQLite does not mean discarding unreferenced games or original commentary.
- Use stable IDs, titles, and structured tag fields for queries. Compute exact
  counts with tools rather than loading the entire catalog into model context.
- Keep useful findings, personal observations, and project decisions in Markdown.
- Record which aspects of a game inspire a design, rather than only its title.
- Preserve sources and relevant sampling context for review analyses.
- Keep personal commentary separate from imported fields so refreshes preserve it.
- Start with catalog import, title/ID lookup, and multi-tag counts. Keep database
  checkpoint and restore steps simple. No cloud service is currently required.
- Final schema, database file placement, and Git data-versioning mechanics need
  a concrete migration design; no database has been created or imported yet.

### Migration scope and remaining design

- Consolidate relevant material from games-research and personal into Life Atlas.
- The user reports roughly 200,000 notes in a separate games-research worktree.
  That worktree has not been inspected in this brainstorming session. Migration
  must identify the authoritative source and account for its newer material.
- Update on 2026-09-09: Git now lists only the games-research main checkout,
  containing 320,179 tracked Markdown files after catalog reconciliation and
  an ideation merge. See [[Projects/Life Atlas Foundation|the consolidation project]]
  for the observed source commit and uncommitted changes. No catalog was imported.
- Preserve existing history, uncommitted work, links, attachments, and useful
  dream-house brainstorming artifacts when designing the migration.
- Folder migration, database import, attachment handling, and recovery mechanics
  remain to be designed. Preserve source repositories, record contents, stable
  IDs, and meaningful links; avoid importing the full catalog as active vault notes.

### Decision history

- 2026-09-08: Initially chose a database for bulk research with lightweight game
  notes for references.
- 2026-09-09: Superseded that choice with Markdown game notes to keep the workflow
  simple. SQLite and Git export/snapshot approaches remain deferred ideas.
- 2026-09-09, after testing the full game vault: restored the SQLite direction
  because the computer struggled with the large note collection. This supersedes
  the earlier same-day deferral; simple operation remains a priority.
