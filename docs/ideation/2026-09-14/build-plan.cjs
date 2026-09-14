const fs = require('node:fs');
const path = require('node:path');
const dir = __dirname;
const catalog = JSON.parse(fs.readFileSync(path.join(dir, '../2026-09-11/dist/catalog.json'), 'utf8'));
const items = catalog.groups.flatMap(g => g.items.map(i => ({ ...i, group: g.title, kind: g.kind })));
// Catalogue IDs remain unchanged. A-prefixed IDs are explicitly added prerequisites.
const bootstrap = JSON.parse(fs.readFileSync(path.join(dir, 'quality-bootstrap.json'), 'utf8'));
const phases = [
  ['0', 'Establish quality and coverage gates before all other work'],
  ['1', 'Decide the visual baseline and prove the desktop toolchain'],
  ['2', 'Build durable content and shared write rules'],
  ['3', 'Make a dependable writing workspace'],
  ['4', 'Connect knowledge, projects, tasks, and resources'],
  ['5', 'Finish review, recovery, and the first usable slice'],
  ['6', 'Connect external agents through the same rules'],
  ['7', 'Validate the complete First release in daily use'],
];
// [catalogue ID, phase, hard prerequisites, acceptance checks]. Order is an intentional topological order.
const rows = [
  ['B01',0,[],bootstrap.checks],
  [226,1,['B01'],['Record a provisional mix: Studio navigation, Paper writing, Atlas item pages, Gallery media presentation, and Review changes.','Define initial screen routes, empty states, loading/error states, and focus behavior; link the existing five studies. No new approval round is required to start.']],
  [187,1,['B01'],['Establish strict TypeScript configuration and clear renderer, service, and shared-contract package boundaries.','A clean checkout can type-check using documented commands and a locked dependency set.']],
  [189,1,[187],['Build and serve the renderer through Vite with reproducible development and production commands.','Production asset paths work inside the packaged desktop app; no hosted backend is required.']],
  [188,1,[189],['Mount the React application with routing by stable item ID and reusable loading/error boundaries.','Demonstrate a minimal screen and an error recovery path without embedding domain writes in components.']],
  [186,1,[188],['Launch the Windows desktop shell with isolated renderer context, sandboxing where supported, and a minimal validated preload bridge.','Record startup/memory observations and navigation/open-external rules; personal data is unavailable to untrusted content.']],
  [190,1,[186,226],['Define Ariadne spacing, typography, color, focus, and density tokens with accessible Radix interaction primitives.','Demonstrate keyboard-operable menus/dialogs and readable contrast in the chosen initial theme.']],
  [191,1,[190],['Exercise Tiptap/ProseMirror with long notes, tables, rich paste, IME, selection, undo/redo, and external document updates.','Record evidence and an editor decision, including behavior for a dirty local document receiving a newer revision.']],
  [197,1,[186],['Prove Drizzle and better-sqlite3 can create, migrate, query, and reopen a real database in development and a packaged Windows build.','Document Electron/native ABI compatibility and the selected versions; this is a feasibility gate, not the final domain schema.']],
  [213,1,[197],['Produce an installable Windows development build with Electron Forge and locked dependencies.','Install, launch, close, and relaunch it on a clean test profile; document unsigned-build limitations and preserve user data on app replacement.']],
  [211,1,[197],['Provide Vitest and real temporary SQLite integration fixtures with isolated resource directories and deterministic cleanup.','Establish test helpers for transactions, stale writes, failure injection, and restart; feature-specific tests are added with their owning issues.']],
  [212,1,[213,190],['Add a browser smoke harness and a packaged-desktop launch smoke check with captured failure artifacts.','Verify window launch, navigation, and keyboard focus; document any manual fallback for experimental Electron automation.']],
  ['A02',1,[211,212],['Run install, type-check, unit/database tests, renderer build, and Windows package smoke checks on pull requests in CI.','Keep jobs reproducible, use synthetic data only, and document the required green checks before merging; do not change repository rules without a separate decision.']],
  [166,2,[213],['Choose and document a per-user application-data directory independent of source checkout and app installation.','Separate database, managed resources, cache, logs, and local credentials; a fresh Git checkout contains no personal content.']],
  [194,2,[166],['Host domain/database work outside the renderer with explicit process ownership and a bounded job queue.','Show cancellation, structured errors, graceful shutdown, and worker failure recovery without blocking typing.']],
  [195,2,[194,197],['Establish the transactional SQLite store, connection lifecycle, foreign-key enforcement, and schema-version metadata.','Verify commit, rollback, reopen, and connection failure behavior using a real database.']],
  ['A01',2,[195,211],['Implement ordered, versioned database migrations with a pre-upgrade consistent backup and explicit supported-version checks.','Test a failed upgrade and a future schema version: retain the original data, provide a recovery path, and never silently reset the database.']],
  [196,2,['A01'],['Enable WAL on supported local storage and serialize writes through a single owner with bounded busy handling.','Test concurrent reads, competing writes, shutdown/checkpoint behavior, and recovery after an interrupted write.']],
  [29,2,[196],['Assign opaque stable IDs independent of titles, paths, projects, and source-provider IDs.','Test rename/reorganization and ID uniqueness; define durable internal link encoding.']],
  [31,2,[29],['Define common fields and versioned type-specific payloads for notes, projects, games, tasks, media, sources, and collections.','Support minimal title/URL source records for links now; richer source capture and research UI remain catalogue 66/65 in Next.']],
  [30,2,[31],['Allow valid items with no project membership and expose a way to retrieve them.','Deleting a project must not implicitly delete its reusable items; verify standalone creation and reopen.']],
  [198,2,[30],['Store links and memberships relationally with integrity constraints and indexes in both directions.','Support bounded neighborhood reads and cycles without loading the entire graph.']],
  [33,2,[198],['Model project and collection memberships as references to one canonical item.','Test one item used in two contexts: updates are shared and removing one membership leaves the item intact.']],
  [200,2,[31,166],['Store imported originals as immutable managed objects with stable resource IDs, hashes, and separate metadata.','Handle interrupted imports, deduplication, missing objects, and safe path resolution; do not garbage-collect objects referenced by retained history.']],
  [192,2,[191,31],['Define and version the editor JSON schema, including stable item references and plain-text extraction.','Test round-trip persistence, unsupported versions, and an example document migration; export adapters must not become the source of truth.']],
  [203,2,[192,198,200],['Define Zod input/output schemas and structured validation errors for supported operations.','Reject malformed IDs, invalid type fields, excessive payloads, and unsafe paths consistently at each boundary.']],
  [193,2,[203],['Create one application-service contract for queries and commands used by UI, HTTP, and MCP adapters.','Centralize validation, authorization hooks, transactions, and domain errors; adapters cannot bypass it or write tables directly.']],
  [202,2,[193],['Implement current records plus durable immutable revisions and change-set records in atomic transactions.','Define revision granularity, proposal state, and resource retention; rollback leaves no partial current/history divergence.']],
  [138,2,[202],['Record actor kind, actor identity, timestamp, and optional external-session reference on changes.','Derive trusted actor identity from the authenticated context rather than accepting spoofed authorship in a payload.']],
  [136,2,[138],['Require expected revisions for mutations and perform the comparison atomically with commit.','A stale request returns structured current/base information without overwriting human work; test concurrent writers.']],
  [137,2,[136],['Apply related create/update/link/tag/task operations as one validated atomic change set.','Return stable result IDs and reject the complete set on any invalid operation or stale base; no partial writes.']],
  [141,2,[137],['Persist request idempotency keys scoped to client and operation with the original result.','A retry after a lost response returns the same created IDs; a reused key with a different payload is rejected.']],
  [146,2,[141,192],['Save and retrieve note revisions across app restarts, with an explicit autosave checkpoint policy.','Keep editor undo separate from durable history and demonstrate recovery of a prior saved document.']],
  [147,2,[146],['Version task status, tags, links, memberships, and relevant metadata as well as note bodies.','Reconstruct before/after state for a multi-type change without losing linked identities or resource references.']],
  [150,2,[147],['Keep proposed agent changes separate from accepted records and ordinary search results.','Accept or reject a group explicitly; accepting revalidates every base revision and applies all changes atomically. Configurable autoapply remains Next.']],
  [159,2,[150,200],['Implement reversible item trash through the same revisioned operations; distinguish it from removing a membership.','Keep links/history intelligible for trashed targets and retain referenced originals; advanced link-repair UI remains Next.']],
  ['A03',2,[159,211],['Provide deterministic seed fixtures covering standalone and shared items, duplicate names, source IDs, media, proposals, conflicts, and revisions.','Add a scalable synthetic catalog and an opt-in sample workspace command; never overwrite an existing workspace or import personal data into tests.']],
  [32,3,['A03',188],['Open each supported item type by stable ID through a shared page route and type-specific fields.','A game or source record is directly visible without a duplicate note; show clear missing/trashed states.']],
  [2,3,[32,190],['Provide a resizable sidebar with stable library, projects, tasks, and changes destinations plus pinned/reordered projects.','Persist navigation preferences and make collapse, resizing, selection, and reordering keyboard-accessible.']],
  [9,3,[2],['Offer compact/comfortable density and adjustable readable text using shared tokens.','Persist preferences and verify text scaling, contrast, and no clipped primary actions.']],
  [11,3,[9],['Verify the initial routes with keyboard-only navigation, predictable focus restoration, screen-reader labels, and text scaling.','Record an accessibility checklist that every later screen follows; this issue establishes the baseline rather than waiting for the entire app.']],
  [13,3,[32,146,191],['Create and edit notes with headings, lists, emphasis, links, quotes, and simple tables using the versioned document format.','Open a saved note after restart and preserve supported structure without converting it to an unrelated record.']],
  [14,3,[13],['Validate selection, copy/paste, composition input, and undo/redo on realistic short and long notes.','Cover focus transitions and external revision arrival without silently replacing unsaved typing.']],
  [15,3,[14,136],['Autosave through shared revision-checked operations and expose saving, saved, and failed states.','Retain dirty content on disk-full/write failure, stale revision, and close/restart; demonstrate an explicit retry/recovery path.']],
  [1,3,[15,2],['Persist the selected project, active/open page identities, and supported panel layout across restart.','Restore safely when an item was trashed or unavailable; First can restore a single active page, with tab groups reserved for Next.']],
  [6,3,[1],['Display recently edited/opened items and useful selected-project context from persisted activity.','Open the canonical item and exclude inaccessible or trashed content from ordinary recents.']],
  [35,4,[15,198],['Create and remove ordinary item-to-item links through shared operations without mandatory relationship types.','Prevent duplicate identical edges and preserve links when target names or memberships change.']],
  [62,4,[32,147],['Preserve original catalog provider IDs, URLs, and imported metadata separately from user-authored interpretation.','Demonstrate editing the overview without destroying source provenance; sample/manual ingestion is sufficient before full migration.']],
  [48,4,[62],['Resolve Ariadne IDs, known provider IDs, and normalized known URLs through indexed exact lookup.','Define provider namespaces and normalization rules; ambiguity is returned explicitly rather than picking the first title match.']],
  [199,4,[192,195],['Build rebuildable SQLite FTS5 indexes for accepted searchable content and explicit title lookup.','Update indexes transactionally or through a recoverable revision cursor; rebuild after restore and exclude pending/trashed content by default. Aliases remain Next.']],
  [56,4,[199,33],['Implement bounded stable pagination and database-derived totals with documented limits.','Test ties, empty results, filtered counts, and changes between pages without silently fetching every record.']],
  [45,4,[56,32],['Provide global text search with snippets, type markers, and links to canonical item pages.','Handle query cancellation, empty/error states, and ambiguous names; never present a truncated page length as the total.']],
  [46,4,[45],['Filter by content type and project membership while retaining query text and pagination semantics.','Verify standalone/shared items and exact filtered counts; changing filters resets incompatible page cursors.']],
  [3,4,[46,11],['Open items or invoke supported actions from a keyboard command dialog using the shared search service.','Handle duplicate names with visible type/context and restore focus on cancel or successful navigation.']],
  [19,4,[35,48,45],['Insert a stable item link into prose using an explicit search/resolve picker for every supported type.','Editing the display label or renaming the target does not break navigation; automatic while-typing suggestions remain Next.']],
  [34,4,[19],['Display incoming references with their source item and useful surrounding text.','Update backlinks on edit/removal and avoid counting repeated occurrences as distinct source items without explanation.']],
  [61,4,[34,62],['Show one game page with source facts, editable overview, and connected notes/references.','Demonstrate Frostpunk referenced by multiple notes/projects without duplicate catalog pages.']],
  [77,4,[6,61,33],['Create a project overview with purpose, working notes, references, and a place for immediate actions.','Navigate between project-local context and shared knowledge while keeping identity and history intact.']],
  [78,4,[77],['Create, rename, reorder, and remove optional project sections containing item references.','Moving an item between sections changes organization only; removing a section never deletes its content implicitly.']],
  [79,4,[77],['Store repository URLs and optional local checkout references as project context.','Open references through validated desktop actions; app history never absorbs code files or automatically executes repository content.']],
  [80,4,[78,19],['Create working notes in a project and attach existing notes/games/sources as shared references.','Reuse one reference in two projects while each project keeps its own explanation in ordinary notes.']],
  [81,4,[32,147],['Create and edit tasks with title, status, optional priority, and linked context through shared operations.','Allow tasks with no project and verify status/history across restart without mandatory dates or estimates.']],
  [82,4,[81,77],['Display and edit a project task list and a minimal all-tasks list using the same canonical records.','A shared task change appears in both lists; this supports First workflow 218 without pulling in Next board layouts or advanced global views.']],
  [94,4,[80,33],['Create named manual collections that select existing items and render a simple list.','Add/remove membership without copying/deleting items and reopen the collection after restart.']],
  [96,4,[94,147],['Assign/remove optional tags on all supported item types through shared operations.','Allow untagged items and preserve tag history; advanced tag filters and taxonomies remain Next.']],
  [107,4,[200,32],['Import a managed original as an addressable media item with metadata and ordinary links.','Show basic file details/open-original behavior; verify repeated use does not duplicate bytes and missing resources are explained. Rich galleries/video tools remain Next.']],
  [206,5,[150,194],['Publish committed revision/change-set notifications over desktop IPC after transactions complete.','Use a durable sequence/cursor or snapshot resync on gaps/reconnect; proposal events are distinguishable from accepted changes.']],
  [140,5,[206,15,82],['Refresh open item, search, task, and related-content views after accepted writes; show proposals separately.','Preserve dirty local edits and surface stale state; test reconnect/resync and two views of one item.']],
  [149,5,[147,13],['Render readable note and structured-field/link diffs with source/actor/base information.','Explain creates, deletes, and unsupported diff nodes with safe fallbacks; raw JSON alone is not the primary review experience.']],
  [148,5,[149,150,140],['Show grouped pending changes with affected items, attribution, and accept/reject actions.','Refresh review state after another view acts; rejected proposals never enter accepted content.']],
  [156,5,[148,136],['Present the submitted base, current saved content, and proposed changes when revisions conflict.','Keep both human and agent work available and provide retry/rebase or discard paths; never silently force overwrite.']],
  [157,5,[156,159],['Restore a chosen saved item state through a revision-checked operation that appends a new revision.','Preserve intervening history and validate restored links/resources; restoring an unavailable original reports the problem.']],
  [210,5,[157,200],['Use a consistent SQLite backup snapshot and derive an immutable resource manifest from that snapshot, including retained history.','Prevent resource collection during copy, verify hashes, and publish only complete backups; concurrent writes cannot produce a mismatched archive.']],
  [163,5,[210],['Expose manual backup destination, progress, cancellation, completion, and actionable failure states.','Include a portable versioned manifest/database/managed-resource set; explicitly list external references that were not copied.']],
  [164,5,[163,'A01'],['Verify manifest, hashes, schema compatibility, row/link/revision/resource counts, then open a restored copy in an isolated workspace.','Test corrupt/incomplete backups and interrupted restore without replacing the active data; activation requires successful validation.']],
  [171,5,[140,56,107,'A03'],['Measure search, list navigation, typing during background work, startup, and memory against a documented representative dataset.','Set explicit budgets and record results on the test machine; use indexed pagination/bounded rendering now, with the specific Next virtualizer optional.']],
  [174,5,[82],['Provide an Ariadne improvement project or collection for friction, missing features, and removal ideas using existing notes/tasks.','Capture and revisit an improvement from the normal workspace without introducing a second issue database.']],
  [216,5,[61,80],['Demonstrate typing Frostpunk, explicitly resolving/linking its canonical item, opening its page, and following backlinks.','Repeat after rename/restart; automatic recognition and recommendation features remain Next.']],
  [217,5,[216],['Record a minimal source item and a finding/decision in ordinary notes, linked into a project.','Trace the decision back to the original URL/provenance and preserve the chain after editing; specialized findings/capture UI remains Next.']],
  [218,5,[82,140],['Demonstrate one task in project and all-tasks lists, then change status and observe both views and history.','First validates shared task state with lists; project/global board presentation stays in Next items 83/84. Original catalogue title is retained for traceability.']],
  [222,5,[157,140],['Restore an earlier item state and observe a new revision plus refreshed open views and search.','Check that later history remains available, stale editors are protected, and retained resources still resolve.']],
  [227,5,[164,171,217,218,222,94,96,79,11,3,'A02'],['Install a fresh build and complete project creation, durable writing, catalog lookup, linking, history, and backup/verified restore.','Record packaged-app evidence and unresolved defects; this is the first personal-use checkpoint and does not require the external-agent lane to be complete.']],
  [142,6,[193,150,138],['Issue/revoke local client credentials, enforce read/write/project scopes, and default external writes to review-first.','Apply authorization before search/count/traversal and at proposal acceptance; protect credentials and reject browser-origin abuse and untrusted requests.']],
  [204,6,[142,141],['Wrap shared operations in an authenticated loopback Hono API with documented OpenAPI request/response/error contracts.','Validate Origin/Host as appropriate, payload limits, revisions, and scopes; use operation IDs and idempotency keys consistently.']],
  [205,6,[204],['Expose supported operations via the official MCP TypeScript SDK with bounded tool schemas and authenticated client context.','Select and document transport/lifecycle behavior and confirm a real external harness can discover and invoke tools; no embedded model runtime.']],
  [133,6,[205],['Publish a documented supported operation set for create/read/update/link/task/proposal/review context.','Exercise representative reads and writes through the adapter; direct database edits are unnecessary and unsupported.']],
  [134,6,[133,48,46],['Expose text search, exact identity resolution, typed candidates, and bounded pagination to agents.','Return ambiguity explicitly and enforce scopes before candidates, counts, and snippets are produced.']],
  [135,6,[134,34],['Return an item and bounded linked context with provenance and revision IDs under explicit item/depth/byte limits.','Handle cycles, truncation, missing targets, and mixed-scope links without leaking inaccessible content.']],
  [220,6,[135,227],['Perform equivalent UI and agent mutations and compare validation, history, identity, and error behavior.','Prove there is one write path with the same stale-write and scope rules; include task/link and note operations.']],
  [221,6,[220,156],['Submit a grouped agent proposal, inspect it in review, accept it, and observe new revisions and refreshed views.','Test rejection and a base revision changing between proposal and acceptance; neither can partially modify accepted content.']],
  [228,6,[221],['Use one real external harness to resolve a game, read context, propose linked notes/tasks, review, and apply.','Demonstrate safe retry, stale revision handling, denied scope, attribution, and reconnect; record exact tested client configuration.']],
  [229,7,[228,174,218],['Use Ariadne for a real game-design effort covering personal writing, shared references, lightweight tasks, external-agent changes, and recovery.','Capture observed friction and verify another backup/restore; retain Life Atlas until the separate full migration milestone is verified.']],
  [225,7,[229],['Review the improvement inbox after real use and record keep/improve/remove decisions with supporting examples.','Confirm all First acceptance checks are complete and select the next small increment; do not automatically start all Next features.']],
];
const additions = {
  B01: {title:bootstrap.title.replace('[Bootstrap B01] ',''), description:bootstrap.description},
  A01: {title:'Safe schema upgrades and migration recovery', description:'Protect existing data as the application schema evolves; provide pre-upgrade backup and a tested failure path.'},
  A02: {title:'Automated pull-request build and verification pipeline', description:'Run reproducible checks and a Windows package smoke test before changes reach daily-use builds.'},
  A03: {title:'Representative sample workspace and scalable test fixtures', description:'Exercise shared knowledge, ambiguous identities, conflicts, resources, and realistic collection sizes before personal data is entrusted to the app.'},
};
const byId = new Map(items.map(i => [String(i.id), i]));
const seen = new Set();
const plan = rows.map(([id,phase,deps,checks], n) => {
  const key = String(id);
  if (seen.has(key)) throw Error('Duplicate '+id);
  for (const dep of deps) if (!seen.has(String(dep))) throw Error(`${id} precedes prerequisite ${dep}`);
  seen.add(key);
  const item = byId.get(key) || {...additions[key], id:key, stage:key==='B01'?'Bootstrap':'First addition', kind:'prerequisite', group:'Added prerequisites'};
  if (!item.title || (typeof id === 'number' && item.stage !== 'First')) throw Error('Invalid First item '+id);
  return {...item, key, order:n, phase, dependencies:deps.map(String), checks, issueTitle:key==='B01'?bootstrap.title:`[First ${key}] ${item.title}`};
});
const first = items.filter(i => i.stage === 'First');
if (first.length !== 89 || first.some(i => !seen.has(String(i.id))) || plan.length !== 93) throw Error('First coverage failure');
// Remove redundant transitive blocker edges without changing reachability.
const lookup = new Map(plan.map(i=>[i.key,i]));
function ancestors(key) { return new Set(lookup.get(key).dependencies.flatMap(d => [d,...ancestors(d)])); }
for (const item of plan) item.dependencies = item.dependencies.filter(d => !item.dependencies.some(other => other !== d && ancestors(other).has(d)));
const decisions = [
  'Quality bootstrap B01 / GitHub #'+bootstrap.issueNumber+' is execution position 0 and blocks both previous roots. It includes its own minimal tooling; existing catalogue IDs and positions 1-92 are unchanged. GitHub enforcement availability is separate from completing runnable checks.',
  'Preserve all 233 catalogue IDs and their original First/Next/Explore classification. First has 89 original items, Next 102, Explore 42; there are no unclassified items.',
  'Add A01 safe upgrades, A02 CI, and A03 representative fixtures as First prerequisites. These complement existing testing/backup items rather than replacing them.',
  'Create one issue for each original First item. Stack issues are enablers; connection/delivery issues are integration or usability gates. Closing an enabler does not close a downstream feature automatically.',
  'Catalogue 218 mentions boards but 83/84 are Next. First proves shared state using project and all-task lists; board layouts and advanced global task views remain Next.',
  'Catalogue 217 uses minimal source records and linked ordinary notes for findings/decisions. Rich source capture, evidence management, and specialized research UI remain Next 65/66.',
  'Catalogue 1 initially restores the supported single-page workspace; richer tabs, tab groups, and split panes remain Next 4/5.',
  'Use explicit link picking for First 19/216. Automatic name recognition, alias suggestions, and semantic search remain Next/Explore.',
  'First 171 requires bounded rendering and measured responsiveness. Next 207 names an optional virtualization library, not a mandatory prerequisite for paginated lists.',
  'Minimal safe handling of trashed targets and schema upgrades is necessary now; richer repair UX (40) and upgrade UX (175) remain Next.',
  'The ordered queue is a safe single-person execution order. Only listed blockers are hard dependencies; unrelated lanes may proceed independently. Integration gates do not block their own component work.',
  'First personal-use checkpoint 227 precedes the agent lane. External credentials/API exposure are implemented only with scoped authorization, review-first, safe retries, and stale-write protection already present.',
  'No full migration, cloud sync, embedded chat, embedded web apps, advanced media interfaces, or automatic application of agent changes is added to First.',
];
const manifest = {version:2,date:'2026-09-14',repository:'thomasmuys/ariadne',counts:{First:89,Next:102,Explore:42,additions:3,bootstrap:1,executionIssues:93},phases,decisions,items:plan};
fs.writeFileSync(path.join(dir,'execution-plan.json'),JSON.stringify(manifest,null,2)+'\n');
const mappingPath=path.join(dir,'github-issues.json');
const mapping=fs.existsSync(mappingPath)?JSON.parse(fs.readFileSync(mappingPath,'utf8')):{};
const ref = key => mapping[key] ? `[#${mapping[key].number}](${mapping[key].url})` : `catalogue ${key}`;
for(const stage of ['First','Next','Explore']) {
  let md=`# Ariadne — ${stage}\n\nOriginal catalogue IDs are preserved. ${items.filter(i=>i.stage===stage).length} original items.\n\n`;
  if(stage==='First') md+='Execution order, the three added prerequisites, and the quality bootstrap are in [EXECUTION-ORDER.md](EXECUTION-ORDER.md).\n\n';
  for(const group of catalog.groups) {
    const selected=group.items.filter(i=>i.stage===stage); if(!selected.length)continue;
    md+=`## ${group.title}\n\n`;
    md+=selected.map(i=>`- **${i.id}. ${i.title}** — ${i.description}${mapping[i.id]?` · ${ref(String(i.id))}`:''}`).join('\n')+'\n\n';
  }
  fs.writeFileSync(path.join(dir,`${stage.toUpperCase()}.md`),md);
}
let md='# Ariadne — First execution order\n\n93 work items: 89 original First entries, 3 added prerequisites, and quality bootstrap B01. Catalogue IDs and GitHub issue numbers are separate identifiers.\n\n';
if(mapping.TRACKER)md+=`GitHub tracker: ${ref('TRACKER')}\n\n`;
md+='## Scope and sequencing decisions\n\n'+decisions.map(s=>'- '+s).join('\n')+'\n\n';
for(const [phase,title] of phases) {
 md+=`## ${phase}. ${title}\n\n| Order | Catalogue ID | Work item | Hard prerequisites |\n| --- | --- | --- | --- |\n`;
 for(const i of plan.filter(i=>String(i.phase)===phase))md+=`| ${i.order} | ${i.key} | ${i.title}${mapping[i.key]?' · '+ref(i.key):''} | ${i.dependencies.map(ref).join(', ')||'Ready to start'} |\n`;
 md+='\n';
}
md+='## Definition of done\n\nEach issue has specific acceptance checks. Implement through shared application services, update the relevant tests/docs, and attach evidence appropriate to the change. Feature screens must preserve keyboard/focus/error behavior. Never close a workflow gate solely because its component issues are closed.\n\n## Later work\n\n- [102 Next entries](NEXT.md)\n- [42 Explore entries](EXPLORE.md)\n- [89 original First entries](FIRST.md)\n\nFull Life Atlas migration and retirement remain Next and require separate verified migration evidence.\n';
fs.writeFileSync(path.join(dir,'EXECUTION-ORDER.md'),md);
console.log(JSON.stringify({counts:manifest.counts,edges:plan.reduce((n,i)=>n+i.dependencies.length,0),roots:plan.filter(i=>!i.dependencies.length).map(i=>i.key),phases:phases.map(([p,t])=>({phase:p,title:t,count:plan.filter(i=>String(i.phase)===p).length}))}));

