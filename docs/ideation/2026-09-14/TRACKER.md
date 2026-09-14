Turn the approved ideation catalogue into a usable local desktop application, starting with First.

**89 original First items + 3 prerequisites + quality bootstrap B01 = 93 work issues.** Next has 102 entries; Explore has 42. Original catalogue IDs are retained and are distinct from GitHub issue numbers.

## Scope decisions

- Preserve all 233 catalogue IDs and their original First/Next/Explore classification. First has 89 original items, Next 102, Explore 42; there are no unclassified items.
- Add A01 safe upgrades, A02 CI, and A03 representative fixtures as First prerequisites. These complement existing testing/backup items rather than replacing them.
- Create one issue for each original First item. Stack issues are enablers; connection/delivery issues are integration or usability gates. Closing an enabler does not close a downstream feature automatically.
- Catalogue 218 mentions boards but 83/84 are Next. First proves shared state using project and all-task lists; board layouts and advanced global task views remain Next.
- Catalogue 217 uses minimal source records and linked ordinary notes for findings/decisions. Rich source capture, evidence management, and specialized research UI remain Next 65/66.
- Catalogue 1 initially restores the supported single-page workspace; richer tabs, tab groups, and split panes remain Next 4/5.
- Use explicit link picking for First 19/216. Automatic name recognition, alias suggestions, and semantic search remain Next/Explore.
- First 171 requires bounded rendering and measured responsiveness. Next 207 names an optional virtualization library, not a mandatory prerequisite for paginated lists.
- Minimal safe handling of trashed targets and schema upgrades is necessary now; richer repair UX (40) and upgrade UX (175) remain Next.
- The ordered queue is a safe single-person execution order. Only listed blockers are hard dependencies; unrelated lanes may proceed independently. Integration gates do not block their own component work.
- First personal-use checkpoint 227 precedes the agent lane. External credentials/API exposure are implemented only with scoped authorization, review-first, safe retries, and stale-write protection already present.
- No full migration, cloud sync, embedded chat, embedded web apps, advanced media interfaces, or automatic application of agent changes is added to First.

## Execution queue

### 0. Establish quality gates before all other work

- [ ] 0. #94 — Catalogue B01: Establish quality and coverage gates before feature work

B01 blocks #2 and #3; every existing First issue depends on one of those roots. Existing catalogue IDs and execution positions 1–92 are preserved. Minimal tooling needed to build the gates belongs to B01; later CI/scaffold issues reuse it.

Follow this order when working sequentially. Hard blockers are recorded on each issue; independent work need not wait for earlier unrelated entries. Check items only after their acceptance checks pass.

### 1. Decide the visual baseline and prove the desktop toolchain

- [ ] 1. #2 — Catalogue 226: Choose a visual mix
- [ ] 2. #3 — Catalogue 187: TypeScript
- [ ] 3. #4 — Catalogue 189: Vite
- [ ] 4. #5 — Catalogue 188: React
- [ ] 5. #6 — Catalogue 186: Electron desktop shell
- [ ] 6. #7 — Catalogue 190: Radix primitives and CSS tokens
- [ ] 7. #8 — Catalogue 191: Tiptap on ProseMirror
- [ ] 8. #9 — Catalogue 197: Drizzle plus better-sqlite3 candidate
- [ ] 9. #10 — Catalogue 213: Electron Forge and locked dependencies
- [ ] 10. #11 — Catalogue 211: Vitest and database integration tests
- [ ] 11. #12 — Catalogue 212: Browser and desktop smoke tests
- [ ] 12. #13 — Catalogue A02: Automated pull-request build and verification pipeline

### 2. Build durable content and shared write rules

- [ ] 13. #14 — Catalogue 166: Separate code and personal data
- [ ] 14. #15 — Catalogue 194: Node service with background workers
- [ ] 15. #16 — Catalogue 195: SQLite primary storage
- [ ] 16. #17 — Catalogue A01: Safe schema upgrades and migration recovery
- [ ] 17. #18 — Catalogue 196: WAL and serialized writes
- [ ] 18. #19 — Catalogue 29: Stable content identity
- [ ] 19. #20 — Catalogue 31: Typed content
- [ ] 20. #21 — Catalogue 30: Content outside projects
- [ ] 21. #22 — Catalogue 198: Relational relationships first
- [ ] 22. #23 — Catalogue 33: Shared records across contexts
- [ ] 23. #24 — Catalogue 200: Separate resource objects
- [ ] 24. #25 — Catalogue 192: Versioned editor JSON
- [ ] 25. #26 — Catalogue 203: Zod boundary validation
- [ ] 26. #27 — Catalogue 193: One application-service layer
- [ ] 27. #28 — Catalogue 202: Mutable current state plus revisions
- [ ] 28. #29 — Catalogue 138: Attribution
- [ ] 29. #30 — Catalogue 136: Revision-checked edits
- [ ] 30. #31 — Catalogue 137: Grouped change sets
- [ ] 31. #32 — Catalogue 141: Safe retries
- [ ] 32. #33 — Catalogue 146: Durable note revisions
- [ ] 33. #34 — Catalogue 147: History beyond text
- [ ] 34. #35 — Catalogue 150: Review-first mode
- [ ] 35. #36 — Catalogue 159: Recoverable trash
- [ ] 36. #37 — Catalogue A03: Representative sample workspace and scalable test fixtures

### 3. Make a dependable writing workspace

- [ ] 37. #38 — Catalogue 32: An openable page for every item
- [ ] 38. #39 — Catalogue 2: Compact navigation
- [ ] 39. #40 — Catalogue 9: Readable density controls
- [ ] 40. #41 — Catalogue 11: Keyboard and accessibility support
- [ ] 41. #42 — Catalogue 13: Rich notes
- [ ] 42. #43 — Catalogue 14: Reliable editing
- [ ] 43. #44 — Catalogue 15: Autosave with visible state
- [ ] 44. #45 — Catalogue 1: Persistent workspace
- [ ] 45. #46 — Catalogue 6: Continue where you left off

### 4. Connect knowledge, projects, tasks, and resources

- [ ] 46. #47 — Catalogue 35: Simple ordinary links
- [ ] 47. #48 — Catalogue 62: Preserved catalog provenance
- [ ] 48. #49 — Catalogue 48: Exact identity lookup
- [ ] 49. #50 — Catalogue 199: SQLite FTS5
- [ ] 50. #51 — Catalogue 56: Bounded results and accurate counts
- [ ] 51. #52 — Catalogue 45: Global search
- [ ] 52. #53 — Catalogue 46: Type and project filters
- [ ] 53. #54 — Catalogue 3: Universal open command
- [ ] 54. #55 — Catalogue 19: Inline item links
- [ ] 55. #56 — Catalogue 34: Backlinks
- [ ] 56. #57 — Catalogue 61: Game detail pages
- [ ] 57. #58 — Catalogue 77: Project overview
- [ ] 58. #59 — Catalogue 78: Flexible project sections
- [ ] 59. #60 — Catalogue 79: Code repository references
- [ ] 60. #61 — Catalogue 80: Project notes and shared references
- [ ] 61. #62 — Catalogue 81: Simple tasks
- [ ] 62. #63 — Catalogue 82: Project task list
- [ ] 63. #64 — Catalogue 94: Manual collections
- [ ] 64. #65 — Catalogue 96: Optional tags across types
- [ ] 65. #66 — Catalogue 107: Media item identity

### 5. Finish review, recovery, and the first usable slice

- [ ] 66. #67 — Catalogue 206: Revision-based change notifications
- [ ] 67. #68 — Catalogue 140: Live updates in open views
- [ ] 68. #69 — Catalogue 149: Readable diffs
- [ ] 69. #70 — Catalogue 148: Change-set inbox
- [ ] 70. #71 — Catalogue 156: Conflict presentation
- [ ] 71. #72 — Catalogue 157: Restore as a new revision
- [ ] 72. #73 — Catalogue 210: SQLite backup API plus resource manifest
- [ ] 73. #74 — Catalogue 163: Manual portable backup
- [ ] 74. #75 — Catalogue 164: Restore verification
- [ ] 75. #76 — Catalogue 171: Responsive large collections
- [ ] 76. #77 — Catalogue 174: Ariadne improvement inbox
- [ ] 77. #78 — Catalogue 216: Writing → references → knowledge
- [ ] 78. #79 — Catalogue 217: Source → finding → project decision
- [ ] 79. #80 — Catalogue 218: Task → project board → global board
- [ ] 80. #81 — Catalogue 222: Restore → new revision → live views
- [ ] 81. #82 — Catalogue 227: Build one durable vertical slice

### 6. Connect external agents through the same rules

- [ ] 82. #83 — Catalogue 142: Scoped local authentication
- [ ] 83. #84 — Catalogue 204: Hono HTTP adapter and OpenAPI contract
- [ ] 84. #85 — Catalogue 205: Official MCP TypeScript SDK
- [ ] 85. #86 — Catalogue 133: Supported read and write operations
- [ ] 86. #87 — Catalogue 134: Search and identity resolution
- [ ] 87. #88 — Catalogue 135: Bounded connected context
- [ ] 88. #89 — Catalogue 220: Editor and agent → shared operations
- [ ] 89. #90 — Catalogue 221: Proposal → review → accepted revision
- [ ] 90. #91 — Catalogue 228: Connect one external harness

### 7. Validate the complete First release in daily use

- [ ] 91. #92 — Catalogue 229: Use it for one real game-design effort
- [ ] 92. #93 — Catalogue 225: Daily use → friction inbox → next increment

## Next — 102 entries

<details>
<summary>Original numbered Next list</summary>

### Everyday workspace

- **4. Side-by-side pages** — Keep a design note beside research, an image, or an experiment.
- **5. Page tabs and tab groups** — Group a working session without moving the underlying content.
- **7. Quick capture from anywhere** — Capture a thought before deciding where it belongs.
- **8. Global inbox** — An optional home for unorganized captures; emptying it is never mandatory.
- **10. Light and dark themes** — Choose per-workspace presentation without changing content.
- **12. Quiet activity feed** — Show meaningful changes without requiring daily rituals or constant notifications.

### Writing and thinking

- **16. Markdown typing shortcuts** — Use familiar shortcuts inside the application-owned editor.
- **17. Slash insertion menu** — Insert supported blocks, references, images, and saved views.
- **18. Document outline** — Jump between sections in long notes.
- **20. Hover or click previews** — Inspect a reference without losing your place.
- **21. Stable section links** — Refer to a passage even after its heading changes.
- **23. Extract a section into a note** — Give growing ideas their own page while retaining usable references.
- **24. Templates** — Reusable starting structures for research, design notes, and project briefs.
- **25. Source-backed quotations** — Keep a quotation connected to its source and location.
- **27. Decisions and open questions** — Mark useful conclusions and unresolved questions inside ordinary notes.

### Shared identity and connections

- **36. Meaningful relationship types** — Optionally express supports, contradicts, inspires, implements, or depends on.
- **37. Relationship annotations** — Explain a connection when surrounding prose is insufficient.
- **38. Aliases** — Recognize alternative names, abbreviations, and previous titles.
- **39. Merge duplicate items** — Preview the merge and preserve links and source identities.
- **40. Missing or trashed targets** — Explain unavailable links and offer repair or restoration.
- **41. Local connection map** — Explore an item's neighborhood with labels and bounded expansion.
- **43. Shared concepts** — Create reusable mechanic or topic pages when useful, without mandatory taxonomy.

### Search, suggestions, and discovery

- **47. Tags, dates, and source filters** — Combine practical filters for large collections.
- **49. Name-based link suggestions** — Recognize titles and aliases after a short typing pause.
- **50. Disambiguation previews** — Distinguish similarly named games, notes, and concepts before linking.
- **51. Dismissible suggestions** — Keep rejected suggestions quiet and avoid silently changing prose.
- **52. Scan an existing note for references** — Find link opportunities in old writing or pasted material.
- **53. Related-content panel** — Combine existing links and text matches with reasons for each result.
- **54. Search inside a collection** — Reuse the same search experience within a bounded library.
- **55. Unlinked mentions** — Find text referring to an item without an explicit link.
- **57. Saved searches** — Return to a useful query without recreating filters.

### Game knowledge and research

- **63. Several source records per game** — Connect store listings to a game without assuming every listing is a distinct game.
- **64. Mechanics notes** — Describe a game's implementation and link it to reusable concepts.
- **65. Evidence-linked findings** — Keep each conclusion connected to articles, excerpts, screenshots, or clips.
- **66. Articles and source records** — Store title, URL, author when known, capture date, and personal annotations.
- **67. Source snapshots** — Preserve permitted captured evidence with its date; distinguish it from a live web page.
- **68. Game comparisons** — Compare selected facts and your findings side by side.
- **69. Research questions** — Gather findings under an unanswered question spanning several games.
- **70. Project inspiration lists** — Reuse games while keeping the project's reasons in project notes.
- **72. Evidence status** — Distinguish sourced observations, interpretations, proposals, and accepted decisions.
- **75. Source deduplication** — Recognize known URLs and identifiers during capture or agent writes.

### Projects and lightweight work

- **83. Project board** — Move the same task records through configurable statuses.
- **84. Global task views** — Combine tasks across selected projects and include tasks with no project.
- **85. Subtasks and checklists** — Break down work only when it helps.
- **86. Task dependencies** — Show blockers without requiring a full scheduling engine.
- **87. Optional dates** — Due dates and reminders when useful; undated work stays valid.
- **88. Linked task outcomes** — Connect completed work to the note, decision, or artifact it produced.
- **90. Project archive** — Hide inactive effort while preserving searchable knowledge and history.
- **92. Project context briefing** — A concise purpose, decisions, evidence, and next-actions view for external agents.

### Collections and reusable views

- **95. Smart collections** — Save filter rules that gather matching content dynamically.
- **97. List view** — A compact representation suitable for mixed content.
- **98. Table view** — Choose columns, sorting, and grouping for structured records.
- **99. Gallery view** — Browse images or mixed reference cards visually.
- **100. Board view** — Group work by a meaningful field; only valid moves change records.
- **102. Save presentation separately** — Reuse a collection with several layouts and column choices.
- **103. Embed a saved view in a note** — Show live results with a clear option for an evidence snapshot.
- **104. Bulk selection and edits** — Preview grouped tagging, linking, or organization changes.

### Images, personal media, and reference boards

- **108. Import or reference originals** — Choose managed copies or externally located originals explicitly.
- **109. Photo gallery** — Browse personal pictures with responsive thumbnails and keyboard navigation.
- **110. Albums and shared collections** — The same photo can appear in several places.
- **111. Lightbox** — Inspect an image at larger size while retaining context.
- **112. Captions and metadata** — Keep your description separate from original file metadata.
- **113. Reference boards** — Arrange images, notes, and sources for visual exploration.
- **115. Resource relocation** — Repair moved library roots without rewriting every note.
- **116. Missing-original indicators** — Retain useful metadata and explain unavailable files.
- **117. Replace a resource with history** — Preserve the prior original while retained revisions need it.

### Web pages and embedded experiments

- **123. Saved web entries** — A URL becomes a linkable item with notes, tags, and project connections.
- **124. Desktop web panels** — Open supported sites alongside Ariadne content.
- **125. Local experiment pages** — Keep a prototype or calculator near the work it supports.
- **126. Clear disconnected state** — Explain when a local server is unavailable and offer retry or external open.
- **127. External-browser fallback** — Open sites that do not behave correctly inside the desktop shell.
- **128. Separate browsing privileges** — Web content receives no automatic access to Ariadne data.

### External-agent integration

- **139. Draft reference scanning** — Offer agents the same candidate-link service as the editor.
- **143. Capability discovery** — Expose supported types, operations, fields, and limits.
- **144. Import previews** — Let agents inspect validation and deduplication results before a large write.

### Review, durable history, and recovery

- **151. Auto-apply with history** — Allow trusted work to apply immediately with the same inspection and recovery.
- **152. Scope policy settings** — Global and project or library overrides; the initial default remains a proposal.
- **153. Stable policy ownership** — Displaying an item elsewhere never silently changes its governing policy.
- **154. Edit a proposal** — Adjust suggested content before accepting it.
- **155. Dependency-aware partial review** — Accept a subset only when its related changes remain valid.
- **158. Revert an applied change set** — Check intervening edits before reversing its effects.
- **160. Resource history retention** — Keep originals referenced by retained revisions; show cleanup implications.
- **161. Named checkpoints** — Mark a useful state before a large import or restructuring.

### Portability, migration, and ongoing usability

- **165. Readable export** — Export notes and structured records with a link/resource manifest; exact formats remain open.
- **167. Verified Life Atlas migration** — Preserve current notes, catalog source identities, commentary, resources, and links.
- **168. Migration preview and report** — Compare counts, hashes, mapped links, failures, and representative rendered content.
- **169. Resumable import** — Restart interrupted imports without duplicating accepted records.
- **170. Progress and cancellation** — Keep long imports or thumbnail work visible and recoverable.
- **172. Storage overview** — Explain managed originals, external references, history, and cache sizes.
- **173. Portable library roots** — Map externally referenced resources when moving to another computer.
- **175. Recoverable app upgrades** — Back up before data migrations and provide understandable failure recovery.

### Recommended technology and architecture

- **201. Sharp thumbnail worker** — Generate previews in background jobs without overwriting originals. [Sharp](https://sharp.pixelplumbing.com/)
- **207. TanStack Virtual** — Render visible rows and gallery items instead of the full catalog. [Virtual](https://tanstack.com/virtual/latest/docs/introduction)
- **208. WebContentsView** — Isolated desktop web surfaces with explicit navigation and privilege boundaries. [Electron](https://www.electronjs.org/docs/latest/api/web-contents-view)
- **209. React Flow for local maps** — Optional UI for bounded relationship diagrams; separate from the storage engine. [React Flow](https://reactflow.dev/)

### How the pieces connect

- **219. Tag or filter → collection → presentation** — Membership rules and layout are separate; views reuse the same content.
- **223. Media original → item → annotations** — The binary, catalog identity, and contextual observations have distinct roles.
- **224. Embedded app → optional integration** — Displaying a page does not grant data access or capture its external history.

### Proposed route to something usable

- **230. Add high-value organization and media** — Use observed needs to prioritize task boards, collections, link suggestions, and galleries.
- **231. Exercise embedded web and larger workloads** — Test target sites, real media, catalog queries, and resource limits before broadening promises.
- **232. Perform a verified full migration** — Include current edits and link fidelity, then deliberately retire Life Atlas when ready.
- **233. Repeat a keep, improve, remove cycle** — Review real usage and maintenance cost; add advanced discovery only when it earns its place.

</details>

## Explore — 42 entries

<details>
<summary>Original numbered Explore list</summary>

### Writing and thinking

- **22. Reusable live excerpts** — Show a source passage in several notes with clear edit ownership.
- **26. Margin annotations** — Add side comments without interrupting the main writing.
- **28. Parallel alternatives** — Compare design options without prematurely replacing the current decision.

### Shared identity and connections

- **42. Connection paths** — Explain how two ideas connect through intervening evidence.
- **44. Contradiction tracking** — Keep competing claims and their evidence visible together.

### Search, suggestions, and discovery

- **58. Conceptual similarity search** — Find relevant ideas with different wording; evaluate a rebuildable semantic index.
- **59. Explain discovery results** — Show matching text, relationship paths, or similarity as different reasons.
- **60. Serendipity shelf** — Occasionally resurface overlooked material relevant to the current work.

### Game knowledge and research

- **71. Mechanics comparison matrix** — Compare pressure, progression, resources, or other chosen dimensions.
- **73. Reading queue** — Track material you intend to inspect without creating a heavyweight task system.
- **74. Research freshness** — Flag evidence that may need rechecking after time or a source change.
- **76. Research gap view** — Show questions with weak evidence or missing comparisons.

### Projects and lightweight work

- **89. Project milestones** — Group meaningful outcomes without mandatory sprints.
- **91. Reusable project starting patterns** — Apply an editable template for a game, research effort, or home project.
- **93. Parked ideas** — Keep ideas visible without treating them as committed tasks.

### Collections and reusable views

- **101. Timeline view** — Browse dated notes, decisions, or media without imposing dates on everything.
- **105. Comparison view** — Place chosen items alongside one another without duplicating them.
- **106. Workspace layouts** — Save a useful arrangement of pages and panels for different activities.

### Images, personal media, and reference boards

- **114. Image-region annotations** — Point to the part of an image that matters.
- **118. Video library** — Organize clips, movies, series, and anime as appropriate types.
- **119. Video playback** — Test actual containers, codecs, subtitles, and seeking before choosing playback scope.
- **120. Timestamp and range links** — Connect a moment or sequence to research and design notes.
- **121. Watch status and resume position** — Personal viewing state without forcing a streaming-service model.
- **122. Contact sheets and visual comparison** — Compare several references or frames at once.

### Web pages and embedded experiments

- **129. Per-device local addresses** — Keep an experiment's identity when its machine or port changes.
- **130. Cooperating app integration** — Give a selected app narrow, explicit data operations.
- **131. Saved browsing arrangements** — Reopen a set of project-related web pages.
- **132. Link external app results** — Capture a result or artifact with provenance and its own Ariadne identity.

### External-agent integration

- **145. Closed-window access** — Consider a tray or background service if real use needs it.

### Review, durable history, and recovery

- **162. Change impact preview** — Show affected views, backlinks, and resources before broader changes.

### Creative extensions to evaluate later

- **176. Question-centered workspaces** — Gather competing answers, evidence, and experiments around one question.
- **177. Idea garden** — Browse promising ideas by maturity without turning them all into projects.
- **178. Decision lineage** — See what evidence led to a decision and what later superseded it.
- **179. Evidence lens** — Temporarily emphasize citations, unsupported claims, and contradictions in a note.
- **180. Concept constellation** — Compare local neighborhoods around several related ideas.
- **181. Research trail** — Save a useful sequence of visited items as a reusable reading path.
- **182. Design recipe collection** — Combine mechanics, constraints, examples, and tradeoffs into reusable patterns.
- **183. Small personal datasets** — Add structured book, tool, recipe, or equipment libraries when actually needed.
- **184. Feed capture** — Bring selected RSS entries into the same source and reading workflow.
- **185. Rule-based housekeeping** — Offer previews for deterministic tagging or organization rules, with history.

### Recommended technology and architecture

- **214. Tauri alternative** — Evaluate if footprint outweighs Chromium consistency and web-panel integration needs. [Tauri](https://v2.tauri.app/start/)
- **215. Additional indexes or hosted storage** — Evaluate semantic or graph indexes and hosted database/object storage only against measured needs.

</details>

## Completion and next step

Start with #94 (quality and coverage bootstrap). After it passes, continue with catalogue 226 (a provisional visual baseline) and 187 (TypeScript foundation). Checkpoint 227 is the first usable personal workspace; 228 adds a verified external harness. Finish with real use (229) and an evidence-based improvement cycle (225). Full migration and retiring Life Atlas remain Next.

These issues plan work; creation does not mean implementation or validation has been completed.

<!-- ariadne-plan:2026-09-14:TRACKER -->
