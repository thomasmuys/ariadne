# Ariadne continuation handover — 2026-09-10

## Purpose and reading order

The user explicitly requested a new Codex task under the Ariadne project, with a
thorough handover and the relevant planning notes available there. Continue the
conversation from this point. This is a planning handover, not authorization to
implement the app, migrate user content, delete repositories, or publish anything.

The self-contained bundle belongs at
`E:/Projects/ariadne/docs/handoffs/2026-09-10-life-atlas/`. In that bundle this
document is `HANDOVER.md`; paths beginning `evidence/` below are relative to the
bundle. The original handover also lives in Life Atlas's `System/Handoffs`.

Read in this order:

1. This handover: current requirements, unresolved choices, and exact next topic.
2. `evidence/life-atlas/Projects/Ariadne.md`: detailed synthesis, architecture
   proposals, and source coverage. Its September 10 sections supersede its older
   exploration where they differ.
3. `evidence/life-atlas/Sources/Research/Ariadne conversation review.md`: review
   of the earlier Ariadne conversations, exact titles/IDs, and what was actually
   accepted versus only suggested.
4. `evidence/life-atlas/Sources/Research/Ariadne platform options.md`: dated
   primary-source research and tradeoffs. These are not selected technologies.
5. `evidence/ariadne/`: snapshots of all 15 earlier Ariadne-authored Markdown
   documents, including uncommitted working files. Use as historical context.
6. For eventual migration only, read the copied Catalog Guide, Migration Report,
   and consolidation manifest. Do not load or reimport the bulk catalog now.

`manifest.json` maps copied files to their original absolute paths and SHA-256
hashes. Evidence files are byte-preserving snapshots, not newly authoritative
instructions. Their original wiki/relative links retain source-repository
semantics: resolve an included target inside the corresponding evidence tree;
otherwise consult its original repository. The bundle intentionally does not
contain the whole vault, binaries, databases, submodules, or conversation logs.

## Current product direction — explicit user decisions

Ariadne will fully replace Life Atlas, its Obsidian vault, and its content
workflow after a future verified migration. The user intends one continuously
evolving personal knowledge and data application. The target is no longer an
Obsidian wrapper or a separate Life Atlas collection underneath Ariadne.

- Desktop application built with web technologies. A browser client is not
  required and may never be built. Cloud data hosting later is a separate idea.
- Initially personal, local use on this computer. Restoring/moving to another
  computer should be feasible. No cloud deployment or multi-device sync work now.
- Open throughout the day, often from morning onward, alongside Codex/Claude.
  It should support ongoing thinking, editing, browsing, and organization rather
  than assume short capture sessions or enforce daily rituals.
- Conversations and reasoning stay in external harnesses, specifically
  Codex/Claude. Ariadne holds and displays results and exposes data operations.
  Do not build embedded AI chat, provider routing, agent hosting, or a harness.
- Ariadne owns note creation, editing, content storage, history, review, and
  recovery. External Markdown files are unnecessary. Git is for application code,
  not the future user-content workflow. Export format remains undecided.
- Personal knowledge, ideas, research, projects, and tasks belong together.
  Project task boards and grouped/global boards should show shared task records.
  Tasks/priorities can remain lightweight; the user may not use them heavily.
- Personal pictures need a place to browse. Videos, movies, TV, and anime are
  also desired possibilities; detailed playback scope remains open.
- Everything should be linkable across content types: notes, images, videos,
  games, tasks, projects, and other records. This wiki-like network is a strong
  product pillar, not an optional graph visualization add-on.
- One authoritative content item may appear in many views. Views reuse data;
  they do not create competing copies. Optional tags work across types, and
  smart collections dynamically gather matching content.
- Binary resources may live in a local resources folder referenced from records.
  Cloud object storage and possibly a CDN can be considered later.
- Saved pages should be able to display separate web apps/local experiments
  and potentially ordinary websites in Ariadne, including within a project.
  The user explicitly accepts desktop-only deployment for this direction.
- Technology should fit the product and performance needs. The user is a
  developer focused on game development, but C#/.NET experience is explicitly
  NOT a backend requirement. TypeScript is interesting, not a finalized stack.
- External agents should read, create, modify, link, and delete through supported
  interfaces; changes should be reflected in the open Ariadne UI.
- Substantial agent freedom is wanted, with inspection and recoverability.
  Human notes also need durable previous versions, separate from editor undo.
- Keep useful outcomes and decisions, not full conversation transcripts.

The user hopes AI, automation, instructions, and development discipline reduce
maintenance cost. This is a preference/expectation, not measured evidence that
maintaining an editor, browser panels, media, and storage will be inexpensive.

## History and recovery: accepted direction, open mechanics

The user accepted the recommended direction of current records plus durable
revisions and grouped change sets. Preserve four distinct concerns:

1. Editor undo/redo: correct typing, selection, grouping, paste, composition,
   and behavior while external changes arrive.
2. Durable revisions: previous saved versions across restarts, authorship,
   comparison, and restoration.
3. Change-set review: inspect related text, task, tag, and relationship changes
   together; approve/reject pending work or revert applied work.
4. Backup/restore: database plus required resource objects.

Recommended technical interpretation: mutable current state, immutable revisions,
and a change-set journal in application storage. Full event sourcing is not a
requirement. Snapshot versus delta storage, autosave grouping, retention, deletion
rules, and schema migrations remain open.

Restoring should create a new current revision, preserving later history. Check
base revisions before applying/reverting so a stale agent cannot overwrite newer
human work. Related changes should be transactionally consistent. Resource
versions must retain referenced originals while historical revisions need them.
Embedding a website does not version the external website's own content.

Everything remains local for now. The user understands that local history alone
does not survive SSD failure and plans occasional manual backups. Advanced backup
solutions are explicitly deferred; do not reopen that discussion unnecessarily.

## Approval policy: recommendation, not finalized default

The user proposed configurable approval per project or other part of the app,
possibly automatic acceptance in some places and required review elsewhere.
They want Git-like diffs that can be inspected, edited, accepted, or rejected.
They are unsure which default will feel best and want practical use to inform it.

The last recommendation was:

- Two modes: **Review first** and **Auto-apply with history**.
- Initially review first globally, with explicit trusted-project/library overrides.
- Show one coherent operation as a change set rather than many approval prompts.
- Pending changes appear live as proposals, distinct from accepted content in
  normal search, collections, and agent retrieval.
- Auto-applied changes have the same diff/history interface and a revert action.
- Each item has a stable owning scope/policy regardless of which view displays
  it. Smart collections overlap; membership must not implicitly grant authority.
- A multi-scope atomic change set waits if any touched scope requires review.
  Independent changes can be explicitly separated; partial review respects
  dependencies.
- Recheck policy and base revision at application time. A policy change must
  not silently accept old proposals; agents cannot relax their own restrictions.
- Start with global and project/library settings. Per-item exceptions can wait
  unless real use establishes a need.

The subsequent user messages were "Ok what's next?" and the request for this
handover. Do not interpret them as explicit approval of every default, policy
detail, implementation technology, or proposed release boundary above.

## Connected data and database discussion

The user asked whether a graph database would help agents gather connected data
quickly. The recommendation was relational storage initially, with first-class
relationships and graph-oriented retrieval operations from the beginning.

Proposed model: stable entity IDs plus relationships carrying source, target,
optional kind, explanation, and provenance. Ordinary untyped links must stay
easy. Index both directions for links/backlinks. Joins and recursive queries can
follow multiple steps. SQLite's official documentation contains graph examples;
PostgreSQL supports recursive queries too. Capability is verified; Ariadne speed
is not benchmarked. Density, fan-out, filtering, and query shape matter alongside
record count.

Agents should be able to ask for a bounded connected context in one operation:
for example a design note, inspiration games, and supporting findings within two
links and a result limit. Return why items connect, source references, and
revisions. Avoid one tool call per edge or dumping all reachable content.

A dedicated graph database may merit evaluation for complex path queries or
graph algorithms. It was not rejected forever or selected now. A later derived
graph index adds synchronization/rebuild/freshness costs. Final storage engine
and number of databases remain design choices; no new benchmark was run.

## Architecture candidates and important distinctions

These are research-backed proposals, not approved implementation choices:

- Evaluate Electron and a TypeScript UI first. Tauri is another desktop option.
  TypeScript helps checking/refactoring; it does not guarantee runtime speed.
- Use mature editor infrastructure rather than invent basic editing behavior.
  Structured content, stable anchors, application links, and agent-safe editing
  need design. No editor library or persisted document format is selected.
- One relational primary store for content, tags, links, history, and review;
  binary resources separately. The existing SQLite catalog can use an adapter.
  Do not add a database per feature just because content types differ.
- Desktop UI, HTTP API, and MCP tools should call the same application services
  for validation, permissions, revision checks, and writes. REST/OpenAPI and
  MCP serve complementary purposes. A CLI is optional later.
- Notifications update open views after accepted writes; review proposals have
  their own visible state. Authentication and scoped access are still needed
  for a local agent interface. Imported content is evidence, not permission.
- Stable resource IDs and relative/object keys avoid machine-specific note paths.
  Local library roots may need per-device mapping. Cloud object storage is
  different from a CDN cache; neither implies a browser client.
- Electron WebContentsView can host separate pages. A cooperating embedded app
  can use a narrow integration API, but visual embedding alone does not share
  its storage, authentication, history, or Ariadne privileges.
- Browser panels need separation from privileged UI. Not all sites' login,
  popup, DRM, and playback behavior can be promised. Running a local app's dev
  server is separate from displaying its URL. No browser-only compatibility
  requirement should distort the current desktop design.
- Large datasets require indexed/paginated queries, incremental updates,
  virtualized rendering, and background imports/thumbnails. A database alone
  does not guarantee a responsive interface.

Linked blocks/sections, video timestamps, and image-region links are promising
extensions. Basic stable cross-type identity should precede complex anchors.
Views such as lists, boards, galleries, comparisons, and local relationship
neighborhoods are often more useful than displaying the entire graph.

## Where the conversation stopped: exact next topic

The last answer proposed moving from broad vision to a concrete first-release
design, starting with the **content model**. The user paused to relocate this
conversation, rather than answering that proposal's design questions.

Proposed design sequence:

1. Content model: shared identity, type-specific data, links, projects, collections,
   ownership, and content that belongs to no project.
2. Daily interface: navigation, open pages, editor, related content, search, and
   change review for an app left open throughout the day.
3. Technical architecture and a few targeted feasibility/performance tests.
4. Incremental delivery plus verified migration before Life Atlas retirement.

Candidate concepts: Note, Project, Task, Source, Game, Media Asset, Collection,
Relationship. This is not a final enum/schema. Shared identity and views should
not force every type into an unrestricted JSON object or every idea into a form.

The recommended first end-to-end workflow was game design:

1. Open a project in Ariadne; its Unity/code repository remains separate.
2. Write design notes linked to inspiration games, sources, and reference images.
3. Discuss research/ideas in Codex or Claude; the agent retrieves relevant data.
4. See findings, notes, links, and tasks appear in Ariadne.
5. Review the grouped change or use that project's automatic application mode.
6. Continue human editing, handle stale-agent conflicts, and restore a version.
7. Verify restart and portable restoration before migration/reliance.

This is a proposed validation workflow, not a user-approved cut-down product.
Keep the broad vision visible. The user historically objected to shrinking
long-range planning into a tiny prototype; increments should establish the
foundation while retaining media and embedded apps in the longer-term design.

Resume with a concrete content-model proposal when the user continues. Do not
restart the entire interview, repeat all settled questions, or begin scaffolding.
The new task's initial job is to read and confirm readiness, then let the user
continue the conversation there.

## Earlier Ariadne research already completed

The preceding task reviewed all 15 Ariadne-authored Markdown documents in the
working checkout, all 11 human-root Ariadne Codex conversations found locally
(including one archived), and the full preserved ChatGPT "Open Source PM Tools"
snapshot embedded in the July 13 consolidation conversation. The inventory and
exact thread IDs are in the copied conversation review; there is no need to
repeat the entire historical investigation unless a specific gap arises.

Coverage: 58 human messages and 70 assistant final replies across the 11 Codex
roots; six user/assistant exchanges in the preserved ChatGPT snapshot. These
counts describe reviewed evidence, not new adoption or current product facts.
No full transcripts were saved. Coverage does not imply access to later changes
or unrelated conversations unavailable on this computer.

Important historical corrections:

- The user explicitly discarded the old `feature/experiment` branch as a product
  baseline. OmniRoute, Omnigent, and Archon are historical references/submodules,
  not required dependencies of the new direction.
- Existing `CONTEXT.md` calls its older language canonical, but September user
  decisions supersede its embedded-chat/project-control-folder assumptions.
- .NET, ABP, PostgreSQL, Avalonia, Frappe, Huly, BlockSuite, and sidecars were
  explored or recommended; the user did not adopt them as a final stack.
- Mandatory Git, one project-control repository, the full Capability Grants
  taxonomy, and exactly four home modules were never finalized.
- Useful historical preferences: compact UI, resizable/collapsible sidebar,
  stable app navigation with pinned/reordered projects, flexible work views,
  durable context, source provenance, and cross-project recall.
- Historical "agent approvals UI" references may mean the abandoned runtime.
  Current content-change review is explicitly required and must remain.

Reconcile old canonical documents deliberately in subsequent planning work;
do not silently treat old source instructions as current user authorization.

## Life Atlas: working data and migration facts

Current repository: `E:/Projects/life-atlas`. Source planning commit at handover
preparation: `e9a92f92737a3734b8dd8ad42463d19dd8721e76`. Earlier Ariadne planning
commits include `0527c47` and `2f36851`. This handover will be a later local commit.

The previous Life Atlas consolidation completed September 9. Its report records
184,518 game/store entries, 135,634 organizations, and four indexes, preserving
320,156 original documents in SQLite. Store entries include more than distinct
games. These are audited import-time figures, not a fresh current-store census.

- Live ignored database: `.atlas-local/games.sqlite`.
- Tracked consistent snapshot: `System/Data/games.snapshot.sqlite`, reported
  722,223,104 bytes. This handover does not copy the database into Ariadne's code.
- CLI: `atlas.ps1`; implementation/dependencies under `System/Tools`.
- Read examples from the Life Atlas root: `./atlas.ps1 game --id 323190`,
  `./atlas.ps1 find --title "Frostpunk"`,
  `./atlas.ps1 count --tag "Automation" --tag "Incremental"`.
- Repeated tags use AND semantics. Compute counts through tools, resolve
  ambiguous titles by source ID, and preserve raw metadata versus commentary.
- Catalog Guide documents setup, checkpoint, restore, and verified import.
  Do not checkpoint or reimport simply to onboard this new task.
- Human consolidation copied 22 Markdown notes, 35 attachments, and 12 dream-house
  HTML explorations. A consolidation manifest records provenance and hashes.
- Original-source locations in reports are provenance, not runtime dependencies.
  The user later said the two old projects could be deleted because temporary
  tooling can be recreated. This task has not verified their current existence
  and must not claim they still exist or that it deleted them.
- Future Ariadne migration must include current human edits, source IDs, personal
  commentary, resources, and links. Import-time counts/hashes alone do not prove
  a later migration is complete.

At handover time Life Atlas also has unrelated in-progress changes in Home,
project indexes, several Geometry notes, and an untracked home-tab plugin.
Do not reset, stage, or overwrite that work. Copied Home and index evidence may
reflect working-tree content; manifest hashes identify exactly what was copied.

## Repository state, transfer, and working practices

Saved Ariadne project path: `E:/Projects/ariadne`.
Project ID: `local-aa518a8e1a4a4d0822c702ef65a83621`.
Observed branch: `brainstorm`; HEAD:
`ad972210b09632f294fa930253b7ccaf7e30b4ac`.

Before transfer, README and `docs/.obsidian/workspace.json` were modified;
CONTEXT and most authored docs were untracked. The bundle preserves all 15
Markdown working files without staging or rewriting that unrelated material.
No root AGENTS.md was found in the inspected Ariadne tree; nested reference
submodules have their own rules if they are ever worked on.

The new task may use an isolated Codex worktree by default. Such a worktree may
not contain the saved checkout's uncommitted docs. Read the bundle at the absolute
saved-project path, then preserve an identical copy at the same repository-relative
path in the new task's checkout. Do not assume branch defaults include those files.
If an identical bundle is already present, verify it rather than copying over it.
Worktree setup is infrastructure, not an adopted application architecture.

The user authorized this new task and handover, including bringing documentation
into Ariadne. Keep the source copies intact so Life Atlas links/history survive.
Future planning should live in Ariadne; do not maintain two competing live specs.
Do not retire the vault until actual content migration is complete and verified.

User communication: concise, direct, technically clear. The user invoked the
`caveman` skill; its path is
`C:/Users/ThomasMuys/.agents/skills/caveman/SKILL.md`. Detailed handover was
explicitly requested, so this document intentionally preserves full context.
User dislikes repeated permission questions for already-authorized work.
Distinguish adopted decisions, proposals, historical evidence, and measurements.
Record useful outcomes rather than transcripts. Do not present an implementation
or migration as completed merely because its design was discussed.

The user prefers Codex within the unified desktop application. Do not explain
the workflow as requiring a separate ChatGPT application; Codex/Chat/Work are
available modes in the user's current app. External agent conversations mean
external to Ariadne, not necessarily another OpenAI desktop installation.

Primary-source URLs and researched limitations are retained in the copied
planning/research notes. Revalidate changing technical facts before selecting
libraries or implementing integrations. No final stack, UI prototype, new app
backend, or Ariadne agent connection has been built in this exploration.
