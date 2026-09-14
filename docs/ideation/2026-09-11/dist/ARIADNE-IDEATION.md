# Ariadne — full ideation proposal

2026-09-11 · 233 stable numbered entries.

A review menu, not an approved specification. The feature details, chosen libraries, review default, and delivery sequence remain proposals. First / Next / Explore indicate suggested sequence, not user acceptance. Change individual priorities freely. Keep original numbers when discussing or editing this version.

Settled boundaries: a local desktop app built with web technology; application-owned content; universal links; external agent conversations; durable history and recovery; code Git separate from user data; occasional manual backups initially. Browser delivery, cloud services, multi-device sync, and embedded AI runtime are not required. Ariadne eventually replaces Life Atlas after verified migration.

The mockups use fictional sample content and externally hosted, attributed reference images. They demonstrate interactions; they are not the application or a live connection to your catalog. Local review choices persist in this preview browser and can be exported.

Recommended starting stack: Electron + TypeScript + React + Vite + Radix/CSS tokens + Tiptap/ProseMirror + SQLite, with shared Node application services and supported HTTP/MCP adapters. This is a recommendation to validate, not a finalized stack. Technical sources were checked against official documentation on 2026-09-11; versions and compatibility must be pinned during implementation.

## Everyday workspace

1. **Persistent workspace** — Reopen your pages, selected project, and panel layout after restart. *[First]*
2. **Compact navigation** — A resizable sidebar with stable app destinations and pinned, reordered projects. *[First]*
3. **Universal open command** — Jump to any item or action from a keyboard shortcut. *[First]*
4. **Side-by-side pages** — Keep a design note beside research, an image, or an experiment. *[Next]*
5. **Page tabs and tab groups** — Group a working session without moving the underlying content. *[Next]*
6. **Continue where you left off** — Surface recent writing and useful project context. *[First]*
7. **Quick capture from anywhere** — Capture a thought before deciding where it belongs. *[Next]*
8. **Global inbox** — An optional home for unorganized captures; emptying it is never mandatory. *[Next]*
9. **Readable density controls** — Compact or comfortable spacing, adjustable text, and accessible contrast. *[First]*
10. **Light and dark themes** — Choose per-workspace presentation without changing content. *[Next]*
11. **Keyboard and accessibility support** — Predictable focus, navigation, selection, screen-reader labels, and text scaling. *[First]*
12. **Quiet activity feed** — Show meaningful changes without requiring daily rituals or constant notifications. *[Next]*

## Writing and thinking

13. **Rich notes** — Headings, lists, emphasis, links, quotes, and simple tables. *[First]*
14. **Reliable editing** — Correct selection, paste, composition input, undo, and redo. *[First]*
15. **Autosave with visible state** — Show saving, saved, or failed; retain unsaved work on failure. *[First]*
16. **Markdown typing shortcuts** — Use familiar shortcuts inside the application-owned editor. *[Next]*
17. **Slash insertion menu** — Insert supported blocks, references, images, and saved views. *[Next]*
18. **Document outline** — Jump between sections in long notes. *[Next]*
19. **Inline item links** — Link games, projects, tasks, media, and sources from prose. *[First]*
20. **Hover or click previews** — Inspect a reference without losing your place. *[Next]*
21. **Stable section links** — Refer to a passage even after its heading changes. *[Next]*
22. **Reusable live excerpts** — Show a source passage in several notes with clear edit ownership. *[Explore]*
23. **Extract a section into a note** — Give growing ideas their own page while retaining usable references. *[Next]*
24. **Templates** — Reusable starting structures for research, design notes, and project briefs. *[Next]*
25. **Source-backed quotations** — Keep a quotation connected to its source and location. *[Next]*
26. **Margin annotations** — Add side comments without interrupting the main writing. *[Explore]*
27. **Decisions and open questions** — Mark useful conclusions and unresolved questions inside ordinary notes. *[Next]*
28. **Parallel alternatives** — Compare design options without prematurely replacing the current decision. *[Explore]*

## Shared identity and connections

29. **Stable content identity** — Renaming or reorganizing an item does not break its links. *[First]*
30. **Content outside projects** — Notes, games, sources, and media can stand on their own. *[First]*
31. **Typed content** — Each type has suitable fields and behavior while sharing common navigation. *[First]*
32. **An openable page for every item** — Catalog records are visible pages, without manually creating duplicate notes. *[First]*
33. **Shared records across contexts** — Reuse one item in many projects and views. *[First]*
34. **Backlinks** — See where an item is referenced and read the surrounding context. *[First]*
35. **Simple ordinary links** — Connect items without selecting a relationship category. *[First]*
36. **Meaningful relationship types** — Optionally express supports, contradicts, inspires, implements, or depends on. *[Next]*
37. **Relationship annotations** — Explain a connection when surrounding prose is insufficient. *[Next]*
38. **Aliases** — Recognize alternative names, abbreviations, and previous titles. *[Next]*
39. **Merge duplicate items** — Preview the merge and preserve links and source identities. *[Next]*
40. **Missing or trashed targets** — Explain unavailable links and offer repair or restoration. *[Next]*
41. **Local connection map** — Explore an item's neighborhood with labels and bounded expansion. *[Next]*
42. **Connection paths** — Explain how two ideas connect through intervening evidence. *[Explore]*
43. **Shared concepts** — Create reusable mechanic or topic pages when useful, without mandatory taxonomy. *[Next]*
44. **Contradiction tracking** — Keep competing claims and their evidence visible together. *[Explore]*

## Search, suggestions, and discovery

45. **Global search** — Search across content types with snippets and clear item identities. *[First]*
46. **Type and project filters** — Narrow results without losing the query. *[First]*
47. **Tags, dates, and source filters** — Combine practical filters for large collections. *[Next]*
48. **Exact identity lookup** — Resolve known catalog IDs, URLs, and application IDs reliably. *[First]*
49. **Name-based link suggestions** — Recognize titles and aliases after a short typing pause. *[Next]*
50. **Disambiguation previews** — Distinguish similarly named games, notes, and concepts before linking. *[Next]*
51. **Dismissible suggestions** — Keep rejected suggestions quiet and avoid silently changing prose. *[Next]*
52. **Scan an existing note for references** — Find link opportunities in old writing or pasted material. *[Next]*
53. **Related-content panel** — Combine existing links and text matches with reasons for each result. *[Next]*
54. **Search inside a collection** — Reuse the same search experience within a bounded library. *[Next]*
55. **Unlinked mentions** — Find text referring to an item without an explicit link. *[Next]*
56. **Bounded results and accurate counts** — Page through large results; calculate totals through queries. *[First]*
57. **Saved searches** — Return to a useful query without recreating filters. *[Next]*
58. **Conceptual similarity search** — Find relevant ideas with different wording; evaluate a rebuildable semantic index. *[Explore]*
59. **Explain discovery results** — Show matching text, relationship paths, or similarity as different reasons. *[Explore]*
60. **Serendipity shelf** — Occasionally resurface overlooked material relevant to the current work. *[Explore]*

## Game knowledge and research

61. **Game detail pages** — Combine catalog facts, editable overview, and connected research. *[First]*
62. **Preserved catalog provenance** — Keep original source IDs and metadata separate from your interpretation. *[First]*
63. **Several source records per game** — Connect store listings to a game without assuming every listing is a distinct game. *[Next]*
64. **Mechanics notes** — Describe a game's implementation and link it to reusable concepts. *[Next]*
65. **Evidence-linked findings** — Keep each conclusion connected to articles, excerpts, screenshots, or clips. *[Next]*
66. **Articles and source records** — Store title, URL, author when known, capture date, and personal annotations. *[Next]*
67. **Source snapshots** — Preserve permitted captured evidence with its date; distinguish it from a live web page. *[Next]*
68. **Game comparisons** — Compare selected facts and your findings side by side. *[Next]*
69. **Research questions** — Gather findings under an unanswered question spanning several games. *[Next]*
70. **Project inspiration lists** — Reuse games while keeping the project's reasons in project notes. *[Next]*
71. **Mechanics comparison matrix** — Compare pressure, progression, resources, or other chosen dimensions. *[Explore]*
72. **Evidence status** — Distinguish sourced observations, interpretations, proposals, and accepted decisions. *[Next]*
73. **Reading queue** — Track material you intend to inspect without creating a heavyweight task system. *[Explore]*
74. **Research freshness** — Flag evidence that may need rechecking after time or a source change. *[Explore]*
75. **Source deduplication** — Recognize known URLs and identifiers during capture or agent writes. *[Next]*
76. **Research gap view** — Show questions with weak evidence or missing comparisons. *[Explore]*

## Projects and lightweight work

77. **Project overview** — Purpose, working notes, useful references, and immediate next actions. *[First]*
78. **Flexible project sections** — Organize ideation, design, research, tasks, or personal sections. *[First]*
79. **Code repository references** — Link a Unity or other code project while keeping its files in its own repository. *[First]*
80. **Project notes and shared references** — Keep local working context alongside reusable knowledge. *[First]*
81. **Simple tasks** — Title, status, optional priority, and linked context. *[First]*
82. **Project task list** — A lightweight starting view without mandatory estimates or due dates. *[First]*
83. **Project board** — Move the same task records through configurable statuses. *[Next]*
84. **Global task views** — Combine tasks across selected projects and include tasks with no project. *[Next]*
85. **Subtasks and checklists** — Break down work only when it helps. *[Next]*
86. **Task dependencies** — Show blockers without requiring a full scheduling engine. *[Next]*
87. **Optional dates** — Due dates and reminders when useful; undated work stays valid. *[Next]*
88. **Linked task outcomes** — Connect completed work to the note, decision, or artifact it produced. *[Next]*
89. **Project milestones** — Group meaningful outcomes without mandatory sprints. *[Explore]*
90. **Project archive** — Hide inactive effort while preserving searchable knowledge and history. *[Next]*
91. **Reusable project starting patterns** — Apply an editable template for a game, research effort, or home project. *[Explore]*
92. **Project context briefing** — A concise purpose, decisions, evidence, and next-actions view for external agents. *[Next]*
93. **Parked ideas** — Keep ideas visible without treating them as committed tasks. *[Explore]*

## Collections and reusable views

94. **Manual collections** — Choose a set of existing items without copying them. *[First]*
95. **Smart collections** — Save filter rules that gather matching content dynamically. *[Next]*
96. **Optional tags across types** — Tag notes, games, media, and tasks; untagged content remains valid. *[First]*
97. **List view** — A compact representation suitable for mixed content. *[Next]*
98. **Table view** — Choose columns, sorting, and grouping for structured records. *[Next]*
99. **Gallery view** — Browse images or mixed reference cards visually. *[Next]*
100. **Board view** — Group work by a meaningful field; only valid moves change records. *[Next]*
101. **Timeline view** — Browse dated notes, decisions, or media without imposing dates on everything. *[Explore]*
102. **Save presentation separately** — Reuse a collection with several layouts and column choices. *[Next]*
103. **Embed a saved view in a note** — Show live results with a clear option for an evidence snapshot. *[Next]*
104. **Bulk selection and edits** — Preview grouped tagging, linking, or organization changes. *[Next]*
105. **Comparison view** — Place chosen items alongside one another without duplicating them. *[Explore]*
106. **Workspace layouts** — Save a useful arrangement of pages and panels for different activities. *[Explore]*

## Images, personal media, and reference boards

107. **Media item identity** — Originals and their metadata remain linkable beyond any one note. *[First]*
108. **Import or reference originals** — Choose managed copies or externally located originals explicitly. *[Next]*
109. **Photo gallery** — Browse personal pictures with responsive thumbnails and keyboard navigation. *[Next]*
110. **Albums and shared collections** — The same photo can appear in several places. *[Next]*
111. **Lightbox** — Inspect an image at larger size while retaining context. *[Next]*
112. **Captions and metadata** — Keep your description separate from original file metadata. *[Next]*
113. **Reference boards** — Arrange images, notes, and sources for visual exploration. *[Next]*
114. **Image-region annotations** — Point to the part of an image that matters. *[Explore]*
115. **Resource relocation** — Repair moved library roots without rewriting every note. *[Next]*
116. **Missing-original indicators** — Retain useful metadata and explain unavailable files. *[Next]*
117. **Replace a resource with history** — Preserve the prior original while retained revisions need it. *[Next]*
118. **Video library** — Organize clips, movies, series, and anime as appropriate types. *[Explore]*
119. **Video playback** — Test actual containers, codecs, subtitles, and seeking before choosing playback scope. *[Explore]*
120. **Timestamp and range links** — Connect a moment or sequence to research and design notes. *[Explore]*
121. **Watch status and resume position** — Personal viewing state without forcing a streaming-service model. *[Explore]*
122. **Contact sheets and visual comparison** — Compare several references or frames at once. *[Explore]*

## Web pages and embedded experiments

123. **Saved web entries** — A URL becomes a linkable item with notes, tags, and project connections. *[Next]*
124. **Desktop web panels** — Open supported sites alongside Ariadne content. *[Next]*
125. **Local experiment pages** — Keep a prototype or calculator near the work it supports. *[Next]*
126. **Clear disconnected state** — Explain when a local server is unavailable and offer retry or external open. *[Next]*
127. **External-browser fallback** — Open sites that do not behave correctly inside the desktop shell. *[Next]*
128. **Separate browsing privileges** — Web content receives no automatic access to Ariadne data. *[Next]*
129. **Per-device local addresses** — Keep an experiment's identity when its machine or port changes. *[Explore]*
130. **Cooperating app integration** — Give a selected app narrow, explicit data operations. *[Explore]*
131. **Saved browsing arrangements** — Reopen a set of project-related web pages. *[Explore]*
132. **Link external app results** — Capture a result or artifact with provenance and its own Ariadne identity. *[Explore]*

## External-agent integration

133. **Supported read and write operations** — External agents use application rules rather than editing the database directly. *[First]*
134. **Search and identity resolution** — Agents can resolve names and inspect ambiguous candidates. *[First]*
135. **Bounded connected context** — Retrieve an item, relevant neighbors, sources, and revisions together. *[First]*
136. **Revision-checked edits** — Reject stale writes with useful reconciliation information. *[First]*
137. **Grouped change sets** — Submit related note, task, tag, and link changes coherently. *[First]*
138. **Attribution** — Record human or agent authorship and an optional external-session reference. *[First]*
139. **Draft reference scanning** — Offer agents the same candidate-link service as the editor. *[Next]*
140. **Live updates in open views** — Show accepted writes and separately identifiable proposals promptly. *[First]*
141. **Safe retries** — Prevent duplicate creations when an agent repeats a request. *[First]*
142. **Scoped local authentication** — Authenticate clients and apply scope rules even on the same computer. *[First]*
143. **Capability discovery** — Expose supported types, operations, fields, and limits. *[Next]*
144. **Import previews** — Let agents inspect validation and deduplication results before a large write. *[Next]*
145. **Closed-window access** — Consider a tray or background service if real use needs it. *[Explore]*

## Review, durable history, and recovery

146. **Durable note revisions** — Previous saved versions survive editor closure and app restart. *[First]*
147. **History beyond text** — Include changes to tasks, tags, relationships, and relevant item metadata. *[First]*
148. **Change-set inbox** — Inspect one coherent operation instead of many disconnected prompts. *[First]*
149. **Readable diffs** — Compare text and structured changes in a suitable presentation. *[First]*
150. **Review-first mode** — Hold proposed changes separately from accepted content. *[First]*
151. **Auto-apply with history** — Allow trusted work to apply immediately with the same inspection and recovery. *[Next]*
152. **Scope policy settings** — Global and project or library overrides; the initial default remains a proposal. *[Next]*
153. **Stable policy ownership** — Displaying an item elsewhere never silently changes its governing policy. *[Next]*
154. **Edit a proposal** — Adjust suggested content before accepting it. *[Next]*
155. **Dependency-aware partial review** — Accept a subset only when its related changes remain valid. *[Next]*
156. **Conflict presentation** — Show newer human changes when an agent used an older base revision. *[First]*
157. **Restore as a new revision** — Recover earlier content while preserving subsequent history. *[First]*
158. **Revert an applied change set** — Check intervening edits before reversing its effects. *[Next]*
159. **Recoverable trash** — Distinguish removing a view membership from deleting a record or original. *[First]*
160. **Resource history retention** — Keep originals referenced by retained revisions; show cleanup implications. *[Next]*
161. **Named checkpoints** — Mark a useful state before a large import or restructuring. *[Next]*
162. **Change impact preview** — Show affected views, backlinks, and resources before broader changes. *[Explore]*

## Portability, migration, and ongoing usability

163. **Manual portable backup** — Create a consistent database snapshot plus all managed resources it references. *[First]*
164. **Restore verification** — Check contents and open restored data before relying on the backup. *[First]*
165. **Readable export** — Export notes and structured records with a link/resource manifest; exact formats remain open. *[Next]*
166. **Separate code and personal data** — Application Git history does not become the user-content workflow. *[First]*
167. **Verified Life Atlas migration** — Preserve current notes, catalog source identities, commentary, resources, and links. *[Next]*
168. **Migration preview and report** — Compare counts, hashes, mapped links, failures, and representative rendered content. *[Next]*
169. **Resumable import** — Restart interrupted imports without duplicating accepted records. *[Next]*
170. **Progress and cancellation** — Keep long imports or thumbnail work visible and recoverable. *[Next]*
171. **Responsive large collections** — Indexed queries, pagination, visible-item rendering, and background work. *[First]*
172. **Storage overview** — Explain managed originals, external references, history, and cache sizes. *[Next]*
173. **Portable library roots** — Map externally referenced resources when moving to another computer. *[Next]*
174. **Ariadne improvement inbox** — Capture friction, missing features, and removal ideas during daily use. *[First]*
175. **Recoverable app upgrades** — Back up before data migrations and provide understandable failure recovery. *[Next]*

## Creative extensions to evaluate later

176. **Question-centered workspaces** — Gather competing answers, evidence, and experiments around one question. *[Explore]*
177. **Idea garden** — Browse promising ideas by maturity without turning them all into projects. *[Explore]*
178. **Decision lineage** — See what evidence led to a decision and what later superseded it. *[Explore]*
179. **Evidence lens** — Temporarily emphasize citations, unsupported claims, and contradictions in a note. *[Explore]*
180. **Concept constellation** — Compare local neighborhoods around several related ideas. *[Explore]*
181. **Research trail** — Save a useful sequence of visited items as a reusable reading path. *[Explore]*
182. **Design recipe collection** — Combine mechanics, constraints, examples, and tradeoffs into reusable patterns. *[Explore]*
183. **Small personal datasets** — Add structured book, tool, recipe, or equipment libraries when actually needed. *[Explore]*
184. **Feed capture** — Bring selected RSS entries into the same source and reading workflow. *[Explore]*
185. **Rule-based housekeeping** — Offer previews for deterministic tagging or organization rules, with history. *[Explore]*

## Recommended technology and architecture

186. **Electron desktop shell** — Recommended starting candidate for web UI plus independent web panels; validate memory and packaging. [Electron](https://www.electronjs.org/docs/latest/tutorial/web-embeds/) *[First]*
187. **TypeScript** — Shared language for UI, application logic, and external interfaces. [Handbook](https://www.typescriptlang.org/docs/handbook/intro.html) *[First]*
188. **React** — Component-based UI for editors, panels, tables, and galleries. [React](https://react.dev/learn) *[First]*
189. **Vite** — UI development and build tooling; no server-rendered web framework required. [Vite](https://vite.dev/guide/) *[First]*
190. **Radix primitives and CSS tokens** — Accessible interaction foundations with an Ariadne-specific visual system. [Radix](https://www.radix-ui.com/primitives/docs/overview/introduction) *[First]*
191. **Tiptap on ProseMirror** — Editor candidate; validate long documents, IME, paste, and external updates. [Persistence](https://tiptap.dev/docs/editor/core-concepts/persistence) *[First]*
192. **Versioned editor JSON** — Store a documented structured format with migrations and export adapters. *[First]*
193. **One application-service layer** — Desktop UI, HTTP, and MCP share validation, permissions, revisions, and writes. *[First]*
194. **Node service with background workers** — Move database, imports, and CPU-heavy work away from the UI thread. *[First]*
195. **SQLite primary storage** — Current records, relationships, revisions, and review state in one transactional store. *[First]*
196. **WAL and serialized writes** — Concurrent reading with an explicit write queue; use supported local storage. [SQLite WAL](https://www.sqlite.org/wal.html) *[First]*
197. **Drizzle plus better-sqlite3 candidate** — Typed schema and migrations; verify native Electron packaging before committing. [Drizzle SQLite](https://orm.drizzle.team/docs/sqlite/get-started-sqlite) *[First]*
198. **Relational relationships first** — Index both link directions and offer bounded traversal; graph database remains an alternative. *[First]*
199. **SQLite FTS5** — Full-text and prefix search; add explicit title/alias lookup for references. [FTS5](https://sqlite.org/fts5.html) *[First]*
200. **Separate resource objects** — Stable resource IDs and immutable object keys; thumbnails are rebuildable. *[First]*
201. **Sharp thumbnail worker** — Generate previews in background jobs without overwriting originals. [Sharp](https://sharp.pixelplumbing.com/) *[Next]*
202. **Mutable current state plus revisions** — Start with clear snapshots and change sets; optimize storage after measuring. *[First]*
203. **Zod boundary validation** — Validate data entering from UI, imports, HTTP, and agents. [Zod](https://zod.dev/) *[First]*
204. **Hono HTTP adapter and OpenAPI contract** — A small authenticated local API around shared operations. [Hono on Node](https://hono.dev/docs/getting-started/nodejs) *[First]*
205. **Official MCP TypeScript SDK** — Expose application operations to external harnesses; confirm each client's compatibility. [MCP SDKs](https://modelcontextprotocol.io/docs/sdk) *[First]*
206. **Revision-based change notifications** — Desktop IPC initially; expose a resumable notification interface when needed. *[First]*
207. **TanStack Virtual** — Render visible rows and gallery items instead of the full catalog. [Virtual](https://tanstack.com/virtual/latest/docs/introduction) *[Next]*
208. **WebContentsView** — Isolated desktop web surfaces with explicit navigation and privilege boundaries. [Electron](https://www.electronjs.org/docs/latest/api/web-contents-view) *[Next]*
209. **React Flow for local maps** — Optional UI for bounded relationship diagrams; separate from the storage engine. [React Flow](https://reactflow.dev/) *[Next]*
210. **SQLite backup API plus resource manifest** — Create consistent manual backups; freeze the selected resource set and verify hashes. [Backup API](https://www.sqlite.org/backup.html) *[First]*
211. **Vitest and database integration tests** — Test domain rules, conflict behavior, migrations, and recovery with real databases. [Vitest](https://vitest.dev/guide/) *[First]*
212. **Browser and desktop smoke tests** — Use Playwright where suitable; its Electron automation is experimental. [Playwright Electron](https://playwright.dev/docs/api/class-electron) *[First]*
213. **Electron Forge and locked dependencies** — Package an installable Windows app; add update distribution when needed. [Forge](https://www.electronforge.io/) *[First]*
214. **Tauri alternative** — Evaluate if footprint outweighs Chromium consistency and web-panel integration needs. [Tauri](https://v2.tauri.app/start/) *[Explore]*
215. **Additional indexes or hosted storage** — Evaluate semantic or graph indexes and hosted database/object storage only against measured needs. *[Explore]*

## How the pieces connect

216. **Writing → references → knowledge** — A name resolves to an item; the item page gathers its notes, sources, and backlinks. *[First]*
217. **Source → finding → project decision** — Preserve each step so a design choice can be traced to evidence. *[First]*
218. **Task → project board → global board** — Several views display one task with one current state. *[First]*
219. **Tag or filter → collection → presentation** — Membership rules and layout are separate; views reuse the same content. *[Next]*
220. **Editor and agent → shared operations** — Both use the same identity, validation, revision, and history rules. *[First]*
221. **Proposal → review → accepted revision** — Accepted changes update queries and views; pending changes remain distinguishable. *[First]*
222. **Restore → new revision → live views** — Recovery preserves the timeline and updates every view of the restored item. *[First]*
223. **Media original → item → annotations** — The binary, catalog identity, and contextual observations have distinct roles. *[Next]*
224. **Embedded app → optional integration** — Displaying a page does not grant data access or capture its external history. *[Next]*
225. **Daily use → friction inbox → next increment** — Keep, improve, or remove features based on real use instead of expanding indefinitely. *[First]*

## Proposed route to something usable

226. **Choose a visual mix** — Borrow the best parts of the five studies; avoid a long design-approval sequence. *[First]*
227. **Build one durable vertical slice** — Installable shell, notes, project, catalog lookup, links, history, and manual backup/restore. *[First]*
228. **Connect one external harness** — Read linked context, propose a grouped change, inspect it, apply it, and handle a stale revision. *[First]*
229. **Use it for one real game-design effort** — Capture friction in Ariadne while retaining the existing working data until migration is verified. *[First]*
230. **Add high-value organization and media** — Use observed needs to prioritize task boards, collections, link suggestions, and galleries. *[Next]*
231. **Exercise embedded web and larger workloads** — Test target sites, real media, catalog queries, and resource limits before broadening promises. *[Next]*
232. **Perform a verified full migration** — Include current edits and link fidelity, then deliberately retire Life Atlas when ready. *[Next]*
233. **Repeat a keep, improve, remove cycle** — Review real usage and maintenance cost; add advanced discovery only when it earns its place. *[Next]*

## Design studies

- **01 Studio:** persistent project sidebar, working material, next actions; dark olive/lime.
- **02 Paper:** readable writing, inline reference suggestions, evidence beside prose; pale paper/blue.
- **03 Atlas:** search, game page, research relationships and a local map; deep blue/cyan.
- **04 Gallery:** visual reference collections, large images, selection inspector; charcoal/amber.
- **05 Review:** grouped changes, text and link diffs, acceptance and recovery; light/violet.

Combine the sidebar from Studio, editor from Paper, item pages from Atlas, media layout from Gallery, and review flow from Review. These are compatible design studies, not five competing applications.

## Important implementation checks

- Editor selection, IME, undo, and revision reconciliation while external edits arrive.
- Catalog-sized search, ambiguous titles, paging, and bounded multi-hop retrieval.
- Native database and image-library packaging inside the chosen desktop build.
- Pending versus accepted content, multi-scope atomicity, stale proposals, and reverts.
- Consistent backup of the database plus every resource required by retained revisions.
- Migration source identities, duplicate store records, link anchors, and original-resource fidelity.
- Actual embedded-site login, popup, DRM, and video behavior; external fallback remains available.
