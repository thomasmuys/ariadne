const fs = require('node:fs');
const path = require('node:path');
// These IDs are a review contract: append new items; do not renumber existing items.
const groups = [];
function group(title,kind,lines){groups.push({title,kind,items:lines.trim().split('\n').map(line=>{const [stage,title,...rest]=line.split('|');return {stage,title,description:rest.join('|')}})});}
group('Everyday workspace','feature',`
First|Persistent workspace|Reopen your pages, selected project, and panel layout after restart.
First|Compact navigation|A resizable sidebar with stable app destinations and pinned, reordered projects.
First|Universal open command|Jump to any item or action from a keyboard shortcut.
Next|Side-by-side pages|Keep a design note beside research, an image, or an experiment.
Next|Page tabs and tab groups|Group a working session without moving the underlying content.
First|Continue where you left off|Surface recent writing and useful project context.
Next|Quick capture from anywhere|Capture a thought before deciding where it belongs.
Next|Global inbox|An optional home for unorganized captures; emptying it is never mandatory.
First|Readable density controls|Compact or comfortable spacing, adjustable text, and accessible contrast.
Next|Light and dark themes|Choose per-workspace presentation without changing content.
First|Keyboard and accessibility support|Predictable focus, navigation, selection, screen-reader labels, and text scaling.
Next|Quiet activity feed|Show meaningful changes without requiring daily rituals or constant notifications.
`);
group('Writing and thinking','feature',`
First|Rich notes|Headings, lists, emphasis, links, quotes, and simple tables.
First|Reliable editing|Correct selection, paste, composition input, undo, and redo.
First|Autosave with visible state|Show saving, saved, or failed; retain unsaved work on failure.
Next|Markdown typing shortcuts|Use familiar shortcuts inside the application-owned editor.
Next|Slash insertion menu|Insert supported blocks, references, images, and saved views.
Next|Document outline|Jump between sections in long notes.
First|Inline item links|Link games, projects, tasks, media, and sources from prose.
Next|Hover or click previews|Inspect a reference without losing your place.
Next|Stable section links|Refer to a passage even after its heading changes.
Explore|Reusable live excerpts|Show a source passage in several notes with clear edit ownership.
Next|Extract a section into a note|Give growing ideas their own page while retaining usable references.
Next|Templates|Reusable starting structures for research, design notes, and project briefs.
Next|Source-backed quotations|Keep a quotation connected to its source and location.
Explore|Margin annotations|Add side comments without interrupting the main writing.
Next|Decisions and open questions|Mark useful conclusions and unresolved questions inside ordinary notes.
Explore|Parallel alternatives|Compare design options without prematurely replacing the current decision.
`);
group('Shared identity and connections','feature',`
First|Stable content identity|Renaming or reorganizing an item does not break its links.
First|Content outside projects|Notes, games, sources, and media can stand on their own.
First|Typed content|Each type has suitable fields and behavior while sharing common navigation.
First|An openable page for every item|Catalog records are visible pages, without manually creating duplicate notes.
First|Shared records across contexts|Reuse one item in many projects and views.
First|Backlinks|See where an item is referenced and read the surrounding context.
First|Simple ordinary links|Connect items without selecting a relationship category.
Next|Meaningful relationship types|Optionally express supports, contradicts, inspires, implements, or depends on.
Next|Relationship annotations|Explain a connection when surrounding prose is insufficient.
Next|Aliases|Recognize alternative names, abbreviations, and previous titles.
Next|Merge duplicate items|Preview the merge and preserve links and source identities.
Next|Missing or trashed targets|Explain unavailable links and offer repair or restoration.
Next|Local connection map|Explore an item's neighborhood with labels and bounded expansion.
Explore|Connection paths|Explain how two ideas connect through intervening evidence.
Next|Shared concepts|Create reusable mechanic or topic pages when useful, without mandatory taxonomy.
Explore|Contradiction tracking|Keep competing claims and their evidence visible together.
`);
group('Search, suggestions, and discovery','feature',`
First|Global search|Search across content types with snippets and clear item identities.
First|Type and project filters|Narrow results without losing the query.
Next|Tags, dates, and source filters|Combine practical filters for large collections.
First|Exact identity lookup|Resolve known catalog IDs, URLs, and application IDs reliably.
Next|Name-based link suggestions|Recognize titles and aliases after a short typing pause.
Next|Disambiguation previews|Distinguish similarly named games, notes, and concepts before linking.
Next|Dismissible suggestions|Keep rejected suggestions quiet and avoid silently changing prose.
Next|Scan an existing note for references|Find link opportunities in old writing or pasted material.
Next|Related-content panel|Combine existing links and text matches with reasons for each result.
Next|Search inside a collection|Reuse the same search experience within a bounded library.
Next|Unlinked mentions|Find text referring to an item without an explicit link.
First|Bounded results and accurate counts|Page through large results; calculate totals through queries.
Next|Saved searches|Return to a useful query without recreating filters.
Explore|Conceptual similarity search|Find relevant ideas with different wording; evaluate a rebuildable semantic index.
Explore|Explain discovery results|Show matching text, relationship paths, or similarity as different reasons.
Explore|Serendipity shelf|Occasionally resurface overlooked material relevant to the current work.
`);
group('Game knowledge and research','feature',`
First|Game detail pages|Combine catalog facts, editable overview, and connected research.
First|Preserved catalog provenance|Keep original source IDs and metadata separate from your interpretation.
Next|Several source records per game|Connect store listings to a game without assuming every listing is a distinct game.
Next|Mechanics notes|Describe a game's implementation and link it to reusable concepts.
Next|Evidence-linked findings|Keep each conclusion connected to articles, excerpts, screenshots, or clips.
Next|Articles and source records|Store title, URL, author when known, capture date, and personal annotations.
Next|Source snapshots|Preserve permitted captured evidence with its date; distinguish it from a live web page.
Next|Game comparisons|Compare selected facts and your findings side by side.
Next|Research questions|Gather findings under an unanswered question spanning several games.
Next|Project inspiration lists|Reuse games while keeping the project's reasons in project notes.
Explore|Mechanics comparison matrix|Compare pressure, progression, resources, or other chosen dimensions.
Next|Evidence status|Distinguish sourced observations, interpretations, proposals, and accepted decisions.
Explore|Reading queue|Track material you intend to inspect without creating a heavyweight task system.
Explore|Research freshness|Flag evidence that may need rechecking after time or a source change.
Next|Source deduplication|Recognize known URLs and identifiers during capture or agent writes.
Explore|Research gap view|Show questions with weak evidence or missing comparisons.
`);
group('Projects and lightweight work','feature',`
First|Project overview|Purpose, working notes, useful references, and immediate next actions.
First|Flexible project sections|Organize ideation, design, research, tasks, or personal sections.
First|Code repository references|Link a Unity or other code project while keeping its files in its own repository.
First|Project notes and shared references|Keep local working context alongside reusable knowledge.
First|Simple tasks|Title, status, optional priority, and linked context.
First|Project task list|A lightweight starting view without mandatory estimates or due dates.
Next|Project board|Move the same task records through configurable statuses.
Next|Global task views|Combine tasks across selected projects and include tasks with no project.
Next|Subtasks and checklists|Break down work only when it helps.
Next|Task dependencies|Show blockers without requiring a full scheduling engine.
Next|Optional dates|Due dates and reminders when useful; undated work stays valid.
Next|Linked task outcomes|Connect completed work to the note, decision, or artifact it produced.
Explore|Project milestones|Group meaningful outcomes without mandatory sprints.
Next|Project archive|Hide inactive effort while preserving searchable knowledge and history.
Explore|Reusable project starting patterns|Apply an editable template for a game, research effort, or home project.
Next|Project context briefing|A concise purpose, decisions, evidence, and next-actions view for external agents.
Explore|Parked ideas|Keep ideas visible without treating them as committed tasks.
`);
group('Collections and reusable views','feature',`
First|Manual collections|Choose a set of existing items without copying them.
Next|Smart collections|Save filter rules that gather matching content dynamically.
First|Optional tags across types|Tag notes, games, media, and tasks; untagged content remains valid.
Next|List view|A compact representation suitable for mixed content.
Next|Table view|Choose columns, sorting, and grouping for structured records.
Next|Gallery view|Browse images or mixed reference cards visually.
Next|Board view|Group work by a meaningful field; only valid moves change records.
Explore|Timeline view|Browse dated notes, decisions, or media without imposing dates on everything.
Next|Save presentation separately|Reuse a collection with several layouts and column choices.
Next|Embed a saved view in a note|Show live results with a clear option for an evidence snapshot.
Next|Bulk selection and edits|Preview grouped tagging, linking, or organization changes.
Explore|Comparison view|Place chosen items alongside one another without duplicating them.
Explore|Workspace layouts|Save a useful arrangement of pages and panels for different activities.
`);
group('Images, personal media, and reference boards','feature',`
First|Media item identity|Originals and their metadata remain linkable beyond any one note.
Next|Import or reference originals|Choose managed copies or externally located originals explicitly.
Next|Photo gallery|Browse personal pictures with responsive thumbnails and keyboard navigation.
Next|Albums and shared collections|The same photo can appear in several places.
Next|Lightbox|Inspect an image at larger size while retaining context.
Next|Captions and metadata|Keep your description separate from original file metadata.
Next|Reference boards|Arrange images, notes, and sources for visual exploration.
Explore|Image-region annotations|Point to the part of an image that matters.
Next|Resource relocation|Repair moved library roots without rewriting every note.
Next|Missing-original indicators|Retain useful metadata and explain unavailable files.
Next|Replace a resource with history|Preserve the prior original while retained revisions need it.
Explore|Video library|Organize clips, movies, series, and anime as appropriate types.
Explore|Video playback|Test actual containers, codecs, subtitles, and seeking before choosing playback scope.
Explore|Timestamp and range links|Connect a moment or sequence to research and design notes.
Explore|Watch status and resume position|Personal viewing state without forcing a streaming-service model.
Explore|Contact sheets and visual comparison|Compare several references or frames at once.
`);
group('Web pages and embedded experiments','feature',`
Next|Saved web entries|A URL becomes a linkable item with notes, tags, and project connections.
Next|Desktop web panels|Open supported sites alongside Ariadne content.
Next|Local experiment pages|Keep a prototype or calculator near the work it supports.
Next|Clear disconnected state|Explain when a local server is unavailable and offer retry or external open.
Next|External-browser fallback|Open sites that do not behave correctly inside the desktop shell.
Next|Separate browsing privileges|Web content receives no automatic access to Ariadne data.
Explore|Per-device local addresses|Keep an experiment's identity when its machine or port changes.
Explore|Cooperating app integration|Give a selected app narrow, explicit data operations.
Explore|Saved browsing arrangements|Reopen a set of project-related web pages.
Explore|Link external app results|Capture a result or artifact with provenance and its own Ariadne identity.
`);
group('External-agent integration','feature',`
First|Supported read and write operations|External agents use application rules rather than editing the database directly.
First|Search and identity resolution|Agents can resolve names and inspect ambiguous candidates.
First|Bounded connected context|Retrieve an item, relevant neighbors, sources, and revisions together.
First|Revision-checked edits|Reject stale writes with useful reconciliation information.
First|Grouped change sets|Submit related note, task, tag, and link changes coherently.
First|Attribution|Record human or agent authorship and an optional external-session reference.
Next|Draft reference scanning|Offer agents the same candidate-link service as the editor.
First|Live updates in open views|Show accepted writes and separately identifiable proposals promptly.
First|Safe retries|Prevent duplicate creations when an agent repeats a request.
First|Scoped local authentication|Authenticate clients and apply scope rules even on the same computer.
Next|Capability discovery|Expose supported types, operations, fields, and limits.
Next|Import previews|Let agents inspect validation and deduplication results before a large write.
Explore|Closed-window access|Consider a tray or background service if real use needs it.
`);
group('Review, durable history, and recovery','feature',`
First|Durable note revisions|Previous saved versions survive editor closure and app restart.
First|History beyond text|Include changes to tasks, tags, relationships, and relevant item metadata.
First|Change-set inbox|Inspect one coherent operation instead of many disconnected prompts.
First|Readable diffs|Compare text and structured changes in a suitable presentation.
First|Review-first mode|Hold proposed changes separately from accepted content.
Next|Auto-apply with history|Allow trusted work to apply immediately with the same inspection and recovery.
Next|Scope policy settings|Global and project or library overrides; the initial default remains a proposal.
Next|Stable policy ownership|Displaying an item elsewhere never silently changes its governing policy.
Next|Edit a proposal|Adjust suggested content before accepting it.
Next|Dependency-aware partial review|Accept a subset only when its related changes remain valid.
First|Conflict presentation|Show newer human changes when an agent used an older base revision.
First|Restore as a new revision|Recover earlier content while preserving subsequent history.
Next|Revert an applied change set|Check intervening edits before reversing its effects.
First|Recoverable trash|Distinguish removing a view membership from deleting a record or original.
Next|Resource history retention|Keep originals referenced by retained revisions; show cleanup implications.
Next|Named checkpoints|Mark a useful state before a large import or restructuring.
Explore|Change impact preview|Show affected views, backlinks, and resources before broader changes.
`);
group('Portability, migration, and ongoing usability','feature',`
First|Manual portable backup|Create a consistent database snapshot plus all managed resources it references.
First|Restore verification|Check contents and open restored data before relying on the backup.
Next|Readable export|Export notes and structured records with a link/resource manifest; exact formats remain open.
First|Separate code and personal data|Application Git history does not become the user-content workflow.
Next|Verified Life Atlas migration|Preserve current notes, catalog source identities, commentary, resources, and links.
Next|Migration preview and report|Compare counts, hashes, mapped links, failures, and representative rendered content.
Next|Resumable import|Restart interrupted imports without duplicating accepted records.
Next|Progress and cancellation|Keep long imports or thumbnail work visible and recoverable.
First|Responsive large collections|Indexed queries, pagination, visible-item rendering, and background work.
Next|Storage overview|Explain managed originals, external references, history, and cache sizes.
Next|Portable library roots|Map externally referenced resources when moving to another computer.
First|Ariadne improvement inbox|Capture friction, missing features, and removal ideas during daily use.
Next|Recoverable app upgrades|Back up before data migrations and provide understandable failure recovery.
`);
group('Creative extensions to evaluate later','feature',`
Explore|Question-centered workspaces|Gather competing answers, evidence, and experiments around one question.
Explore|Idea garden|Browse promising ideas by maturity without turning them all into projects.
Explore|Decision lineage|See what evidence led to a decision and what later superseded it.
Explore|Evidence lens|Temporarily emphasize citations, unsupported claims, and contradictions in a note.
Explore|Concept constellation|Compare local neighborhoods around several related ideas.
Explore|Research trail|Save a useful sequence of visited items as a reusable reading path.
Explore|Design recipe collection|Combine mechanics, constraints, examples, and tradeoffs into reusable patterns.
Explore|Small personal datasets|Add structured book, tool, recipe, or equipment libraries when actually needed.
Explore|Feed capture|Bring selected RSS entries into the same source and reading workflow.
Explore|Rule-based housekeeping|Offer previews for deterministic tagging or organization rules, with history.
`);
group('Recommended technology and architecture','stack',`
First|Electron desktop shell|Recommended starting candidate for web UI plus independent web panels; validate memory and packaging. [Electron](https://www.electronjs.org/docs/latest/tutorial/web-embeds/)
First|TypeScript|Shared language for UI, application logic, and external interfaces. [Handbook](https://www.typescriptlang.org/docs/handbook/intro.html)
First|React|Component-based UI for editors, panels, tables, and galleries. [React](https://react.dev/learn)
First|Vite|UI development and build tooling; no server-rendered web framework required. [Vite](https://vite.dev/guide/)
First|Radix primitives and CSS tokens|Accessible interaction foundations with an Ariadne-specific visual system. [Radix](https://www.radix-ui.com/primitives/docs/overview/introduction)
First|Tiptap on ProseMirror|Editor candidate; validate long documents, IME, paste, and external updates. [Persistence](https://tiptap.dev/docs/editor/core-concepts/persistence)
First|Versioned editor JSON|Store a documented structured format with migrations and export adapters.
First|One application-service layer|Desktop UI, HTTP, and MCP share validation, permissions, revisions, and writes.
First|Node service with background workers|Move database, imports, and CPU-heavy work away from the UI thread.
First|SQLite primary storage|Current records, relationships, revisions, and review state in one transactional store.
First|WAL and serialized writes|Concurrent reading with an explicit write queue; use supported local storage. [SQLite WAL](https://www.sqlite.org/wal.html)
First|Drizzle plus better-sqlite3 candidate|Typed schema and migrations; verify native Electron packaging before committing. [Drizzle SQLite](https://orm.drizzle.team/docs/sqlite/get-started-sqlite)
First|Relational relationships first|Index both link directions and offer bounded traversal; graph database remains an alternative.
First|SQLite FTS5|Full-text and prefix search; add explicit title/alias lookup for references. [FTS5](https://sqlite.org/fts5.html)
First|Separate resource objects|Stable resource IDs and immutable object keys; thumbnails are rebuildable.
Next|Sharp thumbnail worker|Generate previews in background jobs without overwriting originals. [Sharp](https://sharp.pixelplumbing.com/)
First|Mutable current state plus revisions|Start with clear snapshots and change sets; optimize storage after measuring.
First|Zod boundary validation|Validate data entering from UI, imports, HTTP, and agents. [Zod](https://zod.dev/)
First|Hono HTTP adapter and OpenAPI contract|A small authenticated local API around shared operations. [Hono on Node](https://hono.dev/docs/getting-started/nodejs)
First|Official MCP TypeScript SDK|Expose application operations to external harnesses; confirm each client's compatibility. [MCP SDKs](https://modelcontextprotocol.io/docs/sdk)
First|Revision-based change notifications|Desktop IPC initially; expose a resumable notification interface when needed.
Next|TanStack Virtual|Render visible rows and gallery items instead of the full catalog. [Virtual](https://tanstack.com/virtual/latest/docs/introduction)
Next|WebContentsView|Isolated desktop web surfaces with explicit navigation and privilege boundaries. [Electron](https://www.electronjs.org/docs/latest/api/web-contents-view)
Next|React Flow for local maps|Optional UI for bounded relationship diagrams; separate from the storage engine. [React Flow](https://reactflow.dev/)
First|SQLite backup API plus resource manifest|Create consistent manual backups; freeze the selected resource set and verify hashes. [Backup API](https://www.sqlite.org/backup.html)
First|Vitest and database integration tests|Test domain rules, conflict behavior, migrations, and recovery with real databases. [Vitest](https://vitest.dev/guide/)
First|Browser and desktop smoke tests|Use Playwright where suitable; its Electron automation is experimental. [Playwright Electron](https://playwright.dev/docs/api/class-electron)
First|Electron Forge and locked dependencies|Package an installable Windows app; add update distribution when needed. [Forge](https://www.electronforge.io/)
Explore|Tauri alternative|Evaluate if footprint outweighs Chromium consistency and web-panel integration needs. [Tauri](https://v2.tauri.app/start/)
Explore|Additional indexes or hosted storage|Evaluate semantic or graph indexes and hosted database/object storage only against measured needs.
`);
group('How the pieces connect','connection',`
First|Writing → references → knowledge|A name resolves to an item; the item page gathers its notes, sources, and backlinks.
First|Source → finding → project decision|Preserve each step so a design choice can be traced to evidence.
First|Task → project board → global board|Several views display one task with one current state.
Next|Tag or filter → collection → presentation|Membership rules and layout are separate; views reuse the same content.
First|Editor and agent → shared operations|Both use the same identity, validation, revision, and history rules.
First|Proposal → review → accepted revision|Accepted changes update queries and views; pending changes remain distinguishable.
First|Restore → new revision → live views|Recovery preserves the timeline and updates every view of the restored item.
Next|Media original → item → annotations|The binary, catalog identity, and contextual observations have distinct roles.
Next|Embedded app → optional integration|Displaying a page does not grant data access or capture its external history.
First|Daily use → friction inbox → next increment|Keep, improve, or remove features based on real use instead of expanding indefinitely.
`);
group('Proposed route to something usable','delivery',`
First|Choose a visual mix|Borrow the best parts of the five studies; avoid a long design-approval sequence.
First|Build one durable vertical slice|Installable shell, notes, project, catalog lookup, links, history, and manual backup/restore.
First|Connect one external harness|Read linked context, propose a grouped change, inspect it, apply it, and handle a stale revision.
First|Use it for one real game-design effort|Capture friction in Ariadne while retaining the existing working data until migration is verified.
Next|Add high-value organization and media|Use observed needs to prioritize task boards, collections, link suggestions, and galleries.
Next|Exercise embedded web and larger workloads|Test target sites, real media, catalog queries, and resource limits before broadening promises.
Next|Perform a verified full migration|Include current edits and link fidelity, then deliberately retire Life Atlas when ready.
Next|Repeat a keep, improve, remove cycle|Review real usage and maintenance cost; add advanced discovery only when it earns its place.
`);
let n=0;for(const g of groups)for(const i of g.items)i.id=++n;
const data={title:'Ariadne — full ideation proposal',date:'2026-09-11',version:1,total:n,groups};
fs.writeFileSync(path.join(__dirname,'dist','catalog.json'),JSON.stringify(data,null,2)+'\n');
let md=`# Ariadne — full ideation proposal\n\n2026-09-11 · ${n} stable numbered entries.\n\nA review menu, not an approved specification. The feature details, chosen libraries, review default, and delivery sequence remain proposals. First / Next / Explore indicate suggested sequence, not user acceptance. Change individual priorities freely. Keep original numbers when discussing or editing this version.\n\nSettled boundaries: a local desktop app built with web technology; application-owned content; universal links; external agent conversations; durable history and recovery; code Git separate from user data; occasional manual backups initially. Browser delivery, cloud services, multi-device sync, and embedded AI runtime are not required. Ariadne eventually replaces Life Atlas after verified migration.\n\nThe mockups use fictional sample content and externally hosted, attributed reference images. They demonstrate interactions; they are not the application or a live connection to your catalog. Local review choices persist in this preview browser and can be exported.\n\nRecommended starting stack: Electron + TypeScript + React + Vite + Radix/CSS tokens + Tiptap/ProseMirror + SQLite, with shared Node application services and supported HTTP/MCP adapters. This is a recommendation to validate, not a finalized stack. Technical sources were checked against official documentation on 2026-09-11; versions and compatibility must be pinned during implementation.\n`;
for(const g of groups){md+=`\n## ${g.title}\n\n`;for(const i of g.items)md+=`${i.id}. **${i.title}** — ${i.description} *[${i.stage}]*\n`;}
md+=`\n## Design studies\n\n- **01 Studio:** persistent project sidebar, working material, next actions; dark olive/lime.\n- **02 Paper:** readable writing, inline reference suggestions, evidence beside prose; pale paper/blue.\n- **03 Atlas:** search, game page, research relationships and a local map; deep blue/cyan.\n- **04 Gallery:** visual reference collections, large images, selection inspector; charcoal/amber.\n- **05 Review:** grouped changes, text and link diffs, acceptance and recovery; light/violet.\n\nCombine the sidebar from Studio, editor from Paper, item pages from Atlas, media layout from Gallery, and review flow from Review. These are compatible design studies, not five competing applications.\n\n## Important implementation checks\n\n- Editor selection, IME, undo, and revision reconciliation while external edits arrive.\n- Catalog-sized search, ambiguous titles, paging, and bounded multi-hop retrieval.\n- Native database and image-library packaging inside the chosen desktop build.\n- Pending versus accepted content, multi-scope atomicity, stale proposals, and reverts.\n- Consistent backup of the database plus every resource required by retained revisions.\n- Migration source identities, duplicate store records, link anchors, and original-resource fidelity.\n- Actual embedded-site login, popup, DRM, and video behavior; external fallback remains available.\n`;
fs.writeFileSync(path.join(__dirname,'ARIADNE-IDEATION.md'),md);
fs.writeFileSync(path.join(__dirname,'dist','ARIADNE-IDEATION.md'),md);
console.log(JSON.stringify({total:n,ranges:groups.map(g=>({title:g.title,from:g.items[0].id,to:g.items.at(-1).id}))},null,2));
