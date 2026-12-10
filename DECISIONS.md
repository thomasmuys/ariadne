# Decisions

Short, dated entries for choices that are hard to reverse. Newest first.

## 2026-12-10: Agents use the app's own web tabs, which the desktop app serves through the host

Agents list, open, read and close web tabs with MCP tools (#448). The tabs live in the desktop app's main process, so the host asks the app: the app calls `browser.serve` on every connect, the host sends each request as a `browser.request` event to that connection only, and the app answers with `browser.answer`. Without the app open, the tools say the browser is not available; the host gives up after 10 to 30 seconds. Agents' tabs open behind the one the user is looking at, in the same browsing session as the user's tabs (signed in where the user is), and say **Agent** in the tab row so the user can watch. Agents may close only the tabs they opened. Only agents over MCP get these tools, not the Chat view. A headless browser in the host was rejected: the user could not watch it, and it would need its own Chromium.

## 2026-12-10: Sprints belong to the workspace, and a task is in at most one

Sprints (#350) are one list for the whole workspace, not one per project, since one person plans one stretch of time across everything. A task points at its sprint (`tasks.sprint_id`, migration 0025) instead of sitting in a join table, so a task is in one sprint at a time and its history is the sprint it was done in: closing a sprint leaves done tasks there and moves the rest on. There is no separate "started" state: the current sprint is the open sprint that starts first. It stays current past its end until it is closed, and once it is closed the next one is current even before its first day, so a board that shows the current sprint never goes empty between two sprints. Sprint changes reach clients as `tasks.changed`, since every sprint change is also a change to the task list.

## 2026-12-10: Runs work with Claude Code or Codex through one harness seam, always on the user's subscription

A run now picks its agent (#336). `Sessions` keeps a run's life the same for every agent (statuses, permission requests, replies, stopping, how it ended), and a small `Harness` interface (`apps/host/src/runs/harness/`) starts the agent program and reports through a sink. Claude Code stays on the Agent SDK. Codex runs as `codex app-server` (JSON-RPC over stdio, the protocol OpenAI's own IDE extension and T3 Code use), not `codex exec`: it has threads to resume, per-command and per-patch approvals, and a model list. Like Claude Code, Codex is the user's own installed program on their own sign-in: Ariadne strips API key variables from its environment and checks `account/read` before the first turn, refusing anything but a ChatGPT sign-in, because Codex would otherwise go on with an API key or another provider. Permission modes map to Codex's sandbox and approval policy (`ask`: read-only and untrusted, `acceptEdits`: workspace-write and untrusted, `plan`: read-only, never ask, told to only plan). Codex reads a reply sent mid-turn when the turn ends rather than at once; the form says so. ACP agents (Gemini CLI and others) can come later as a third harness. The harness is stored per run (`agent_runs.harness`, migration 0025).

## 2026-12-10: Chat changes are undone with a reverse update kept from when they were made

The chat may now edit and rename pages and update tasks (#451). Every write tool call it makes is recorded with what takes it back, in `reply_changes` beside its reply: a created page goes to the trash, a created task is deleted, a rename gets its old title, a task update gets back only the fields, title, place and project it changed (subtasks finished along with it included), and a rename or task field that someone changed again since is left as they left it, and a page edit gets a Yjs update that reverses it. That update is computed right when the edit is made, from the page before and after (the edit replayed under a Yjs `UndoManager` and undone), because the stored page drops deleted text once it is edited; applying it later merges with whatever the user wrote since, like the editor's own undo. Tool calls are recorded through a hook around the in-process MCP server (`ToolHook`), which works because tool handlers that write are synchronous: nothing else can change the store between before and after. Undo is one way: an undone change stays undone. The old `created` column of `conversation_messages` became `page-created` and `task-created` rows in migration 0023.

## 2026-12-10: The Chat view answers through the user's Claude Code, one fresh session per reply

Saved conversations (the Chat view) are answered by Claude through the Claude Agent SDK and the user's installed, signed-in Claude Code, like agent runs, so they use the Claude subscription and never an API key; a reply stops before its first request if Claude Code would sign in with a key. Claude Code starts with no built-in tools, no user settings and only Ariadne's own MCP tools, served in process (`workspaceServer`), so the chat uses exactly the tools agents get. It may read anything and create a few pages and tasks per reply; edits wait for undo (#451). Each reply starts a fresh, unsaved Claude Code session and carries the earlier messages in its prompt, so nothing depends on Claude Code's own session files. The conversations live in the workspace database (`conversations`, `conversation_messages`).

## 2026-12-09: Deleted pages go to a trash for 30 days

Deleting a page (from the tree, the keyboard or an agent over MCP) marks it and every page inside it with `trashed_at` instead of erasing the rows, so content, history, comments, links and stars stay and come back on restore. Lists, search, links, backlinks, search by meaning, favourites and agents treat trashed pages as missing. The page that was trashed itself loses its `parent_id` while in the trash and keeps the old one in `trashed_parent_id`, which has no foreign key: otherwise deleting the parent for good would cascade into a page the user still expects to restore. A restore goes back under that parent at its old position, or to the end of its project's top level when the parent is gone or trashed. The host deletes pages trashed more than 30 days ago at start and hourly; Delete forever and Empty trash do it sooner. Agents can trash pages but not empty the trash.

## 2026-12-09: Feature modules with enforced boundaries, and budgets that only tighten

Most of the code sat in one flat folder per app, and lint was ESLint's recommended set without type information, so nothing but review kept the structure in shape; review caught the same kinds of problems over and over, and large shared files (the task view, the run view, `agent-runs.ts`, `styles.css`) made parallel threads collide. Thomas asked for a codebase that stays easy to change as agents write most of it. The stance, written up in `docs/engineering.md`:

- **Feature modules** (vertical slices by what the app does), each a deep module whose root files are its interface and whose subfolders are private, plus process and package layering. dependency-cruiser checks this in `pnpm check`, along with no cycles, no Node in the renderer and no undeclared dependencies. It was chosen over ESLint import plugins because one rule with back-references covers every feature folder, and it runs in about two seconds. Features move into folders one issue at a time rather than in one big rename that would collide with running work.
- **Lightweight domain-driven design**: one language shared with the glossary and the UI, rules kept in the store that owns the data (or in contracts when several processes must agree), thin RPC, MCP and view adapters. No repositories, aggregates or other ceremony.
- **Type-aware ESLint** (`recommendedTypeChecked` plus a few strict rules) and budgets for file size, function size, complexity, depth and parameters. Code that already broke them is listed in `eslint-suppressions.json` (ESLint's own bulk suppressions) and `file-budgets.json`; both lists may only shrink, and `pnpm check` fails until an improvement is recorded. This is a ratchet, so today's code passes and every change can only make it better.
- **Two-axis review** (Spec and Standards, with a fixed list of code smells), adapted from Matt Pocock's skills, which also gave the deep-module vocabulary. Recurring findings become checks where a tool can judge them.

`pnpm check` takes about a minute locally (type-aware lint adds about 25 seconds).

## 2026-12-09: Runs start the Claude Code the user installed; the app does not ship one

The packaged app does not include Claude Code. Each run starts the `claude` installed on the computer: `ARIADNE_CLAUDE_PATH` if set, else the first found on `PATH` or where the installers put it (`~/.local/bin`, npm's global folder and WinGet's links on Windows, Homebrew and `/usr/local/bin` on macOS, which gives apps a short `PATH`). The Agent SDK's own copy is used only in development, where `pnpm install` puts it next to the SDK. Shipping it would add about 170 MB to every installer and update, and pin Claude Code to the SDK's version, while an installed one updates itself and is already signed in with `claude auth login`. This also keeps Ariadne to what Anthropic allows: the user signs in to the unmodified Claude Code with their own subscription, and Ariadne never handles the sign-in. The search runs at every start, so installing Claude Code needs no restart; without one, the run fails with words on how to install it and sign in.

## 2026-12-09: Agent runs drive the user's own Claude Code, on their subscription

The host runs Claude Code in a project's folder through Anthropic's Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`), which starts the Claude Code program and signs in the way `claude auth login` set it up, so runs count against Thomas's Claude subscription. Thomas chose this over an API key. The host never passes Claude Code `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL` or the Bedrock, Vertex and Foundry switches, so a key left in the environment cannot move a run to API billing; if Claude Code would still sign in with a key (an `env` block or `apiKeyHelper` in its settings), the run ends before its first request and says why. Runs load the user's and the folder's settings, CLAUDE.md and MCP servers, as a terminal session does, and only work in folders linked to the project (or inside them).

Like T3 Code, the host owns each run, so it keeps going when windows close; every message, tool call and changed file is stored in the workspace database as it arrives (`agent_runs`, `agent_run_events`, `agent_run_files`); a reply continues the same Claude Code session (into the running process, or by resuming the session id once it has ended) rather than starting over; the user picks a permission mode (ask, accept edits, plan), and a tool call that needs approval pauses the run until answered, while a reply instead declines it. Runs count as agent work, so an update waits for them (see the host hand-over above). A run that was working when the host stopped is marked interrupted and a reply resumes it. Changed files come from the file tools' inputs (Write, Edit, MultiEdit, NotebookEdit); files changed by shell commands are not listed. Tool output is stored shortened (4,000 characters), since Claude Code's own session keeps the full record.

## 2026-12-09: Windows is built on merges only, not on pull requests

GitHub Actions minutes are a monthly budget (GitHub Pro: 3,000 minutes, Windows minutes counted double), and checking and building on Windows for every pull request push used about a month's worth in a day. Pull requests now run the Linux check only, and the threads run the full suite locally before pushing. The Windows installer is built and released on merges to `main` (Thomas's choice; he tests new builds himself), skipping docs-only merges, and merges that land during a build share the next one. A run can also be started by hand from Actions, which a PR that changes packaging or the updater does on its branch. Windows-only breakage now shows up after merge. If the budget still runs short, building nightly instead is the next step.

## 2026-12-09: Themes come from the OS colour scheme, set by the main process

Light, Dark and Follow system are one setting kept by the main process (`theme.json` in the app's data folder) and applied with Electron's `nativeTheme.themeSource`. That switches `prefers-color-scheme` in every window, so `renderer/theme.css` holds every colour as a token with a dark `@media` block, and windows need no code to repaint, including when the OS changes its mode. The theme is per device, not stored in the host. New styles use tokens only; a hard-coded colour shows up wrong in one of the themes.

## 2026-12-09: Claude leads the team; Thomas sets the product direction

Thomas made Claude the team lead: it owns delivering the best app it can, at high quality, and keeps improving it. Claude now orders the backlog for engineering reasons (bugs, refactors that unblock parallel work, quality, prerequisites), and starts issues sooner when their files are free. Thomas keeps product direction, how many issues run at once (he cares about usage), parking, the pause switch, Start now, credentials and steps that cannot be undone, and the places of issues he moved himself (the view records them in `pinned`). Quality-review issues labelled `bug` go next in the queue and other review issues near the top, as he chose. Questions about ordering or engineering trade-offs no longer go to him.

## 2026-12-09: A page or task belongs to at most one project, with its whole tree

Projects are rows in the workspace database with a name, an icon and linked folder paths; Ariadne stores only the absolute path and never copies or watches the folder. Pages and tasks carry a nullable `project_id`. A page's subpages and a task's subtasks always share its project: moving one moves its tree, nesting under another page or task brings that one's project, and moving a subtask alone to another project takes it out of its parent. Top-level pages are ordered among the pages of the same project, so a sidebar showing one project numbers moves the same way the host does; tasks keep one order per status across all projects. Deleting a project keeps its pages and tasks, in no project. Which project the sidebar shows is kept in the app's `localStorage`, not in the host, so windows share it and the next launch opens on the last one chosen.

## 2026-12-09: Search by meaning runs a local multilingual model into sqlite-vec

The host embeds pages and tasks itself with `paraphrase-multilingual-MiniLM-L12-v2` (384 dimensions, 8-bit quantized, about 120 MB), run by transformers.js on onnxruntime-node. Nothing leaves the machine: the model is downloaded from Hugging Face into `<data dir>/models` the first time, then loads from there. Thomas chose a multilingual model over the smaller English-only `all-MiniLM-L6-v2`, so Dutch and English notes find each other. `multilingual-e5-small` was tried first, but its scores sit between 0.74 and 0.85 for related and unrelated text alike, so no threshold separates them; this model gives unrelated text under 0.16 and related text 0.29 to 0.55, and hits need 0.25.

Vectors live in a sqlite-vec `vec0` table (cosine distance) in the workspace database, one per passage of about 60 words, so long pages are matched by their best passage. The table is created at startup, not in a migration, because it needs the extension loaded; if sqlite-vec fails to load, keyword search still works. Changing the model (`Embedder.id`) drops the vectors and embeds everything again. `ARIADNE_SEMANTIC_SEARCH=off` keeps the model from ever downloading. A cloud embedder can be added behind the same `Embedder` interface. The model files are not pinned to a Hugging Face commit: transformers.js 4.3 then checks online on every load, even with the files cached, so the host could not start the model offline. A changed upstream model would need a new `Embedder.id` to re-embed.

The AI panel's `search_workspace` tool sends the passages it finds to the chat provider the user picked, so the panel can now read beyond the open page. Embedding stays local; what reaches the chat provider is the same kind of content the panel already sends, quoted as untrusted.

## 2026-12-09: The host runs from its own copy and outlives an update

Installed Windows builds run the host from `%LOCALAPPDATA%\ariadne-host\<version>-<build>`, a copy of the install folder whose executable is renamed `ariadne-host.exe`, made at the first launch of each version. The installer stops every process that runs from the install folder (or, without PowerShell, by the app's file name) and cannot replace files in use, so a host running in place dies with every update. Before installing, the app tells the host to stop once no agent is at work (an agent counts as at work for 5 minutes after its last MCP call) and lets it outlive the app; the new version uses it until then and starts a host on the new build afterwards. The old host waits an hour at most, so an agent that never pauses cannot keep an old build running. Costs: a copy of the app on disk (about the size of the install) and a few seconds at the first launch of each version. Copies of older versions are removed once no host uses them; the uninstaller leaves the folder behind. A standalone Node runtime was rejected as a larger download for the same result.

## 2026-12-09: Epics and subtasks are tasks with a parent

An epic is a task with `kind: 'epic'`; any task can sit inside another through `parent_id`. The chain goes at most epic, task, subtask: an epic stays at the top, and a subtask has no tasks of its own. The rules live in `placementProblem` in the contracts, so the host, the app and agents refuse the same things. Deleting a parent leaves its tasks at the top rather than deleting them. Progress counts the tasks directly inside. Moving a parent to Done never finishes its open tasks unless the caller asks (`subtasks: 'done'`); the app asks the user, agents pass it explicitly.

## 2026-12-09: The app updates itself from GitHub releases with electron-updater

Installed Windows builds update with electron-updater's NSIS updater, reading the prereleases CI already publishes to `thomasmuys/ariadne`; CI now attaches `latest.yml` next to each installer. Updates download the whole installer: with private releases electron-updater cannot find the blockmap it needs for partial downloads. The repository is private, so the app needs a read-only GitHub token (Thomas's choice over making the repo public or publishing builds to a second, public repo). The user pastes it once in the app; the main process keeps it encrypted with Electron's `safeStorage` in the app's data folder, not in the host's database, since only the updater uses it. Nothing downloads or installs without a click. Before installing, windows save their edits and the host stops, so the silent installer replaces no file in use; the installer then removes the old version and starts the new one, and the new version deletes the downloaded installer. Keeping agent runs alive across an update (#372) and rolling back a broken build (#373) build on this.

## 2026-12-09: To-do lists are separate from tasks

The slash menu's to-do list uses Tiptap's `taskList` and `taskItem` nodes: checkboxes inside a page, not Ariadne tasks. They live only in the page's document, with a `checked` attribute; turning one into a real task is a separate step. Agents read and write them in Markdown as `- [ ] item` and `- [x] item`.

## 2026-12-09: Task mentions are chips stored by task id

A task mentioned in a page is an inline `taskMention` node with the task's id and the key and title it had when mentioned. Chips show the task's current key, title and status; the stored ones only stand in for a deleted task. The host reads the chips on every save into a `task_mentions` table, so a task lists the pages that mention it. Agents see and write them in Markdown as `[T-12 Title](ariadne:task/<id>)`, which is now part of the MCP contract too.

## 2026-12-09: Page links are chips stored by page id

A link to another page is an inline `pageLink` node with the page's id and the title it had when linked. Chips always show the page's current title, so a rename needs no rewrite of the pages that link to it; the stored title only stands in for a deleted page. The host reads the chips on every save into a `page_links` table for backlinks. Agents see and write links in Markdown as `[Title](ariadne:page/<id>)`, so that format is now part of the MCP contract.

## 2026-12-09: Agents reach the workspace over MCP on localhost with a lasting token

The host serves MCP over streamable HTTP at `127.0.0.1:47701/mcp`, stateless, next to its own WebSocket port. Agents send a bearer token kept in `<data dir>/mcp-token` (mode 600). Unlike the per-launch host token it survives restarts, so an agent is configured once. Requests with an `Origin` header or a foreign `Host` header are refused, which keeps web pages and DNS rebinding out. Agent writes go through `PageStore` like the app's own and are marked as agent changes, so open editors can undo them.

## 2026-12-09: AI provider keys live in the host's database

The host makes every model call, so it holds the provider API keys. They are stored as plain text in the workspace SQLite file, inside the data folder that only the user can open (mode 700). Clients send a key once and afterwards only learn whether one is set and its last four characters; no RPC method returns a key. The host runs without Electron, so Electron's `safeStorage` is not available to it. Moving keys to the OS keychain later only changes where `AiService` reads them.

## 2026-12-09: The host runs as its own process on Electron's Node

The desktop app starts the host as a separate process, never inside the Electron main process, so the host can outlive or restart independently of the window. It runs on the Node 24 that ships inside Electron (`ELECTRON_RUN_AS_NODE=1`), so no separate Node runtime is shipped. better-sqlite3 uses Node-API, so the same prebuilt binary loads in plain Node and in Electron without a rebuild. Packaged builds bundle the host into `out/host/` with its migrations and the SQLite binary, outside any asar archive. `ARIADNE_NODE` can point the host at another Node for debugging.

## 2026-12-08: Fresh start (v2)

The v0 foundation (Electron, React, Tiptap, SQLite, a 93-step plan and heavy process docs) is archived at the `v0-archive` tag. Ariadne restarts with the choices below. Background: the [vision and stack write-up](https://claude.ai/artifact/3X4knHsekxKSw4JAxmWJCk).

- **Host plus clients.** A long-running host service owns data, AI and agents. The desktop app, a later phone or web client and outside agents all use the same API. This lets the UI update or restart without stopping agents, and lets other devices connect.
- **Electron for the desktop client.** Real Chromium tabs on every OS for the browser features, and Node in-process for agent SDKs. Tauri was rejected for WebKit on macOS and Linux, unstable multi-webview, and a Rust backend.
- **TypeScript everywhere, Node 24, pnpm workspace.**
- **Tiptap editor, pages stored as Yjs documents in SQLite,** so offline multi-device sync stays possible later.
- **SQLite for structured data,** with FTS5 for search and sqlite-vec for embeddings.
- **Typed RPC over WebSocket with Zod contracts.** No Effect.
- **Two AI layers:** the Vercel AI SDK for in-app model calls across providers, and agent harnesses (Claude Agent SDK, Codex app-server, ACP) for long-running work.
- **An Ariadne MCP server** so any agent, from any provider, reads and writes the workspace the same way.
- **Projects link folders anywhere on disk.** Ariadne never owns or copies project files.
- **T3 Code is a reference, not a base.** Borrow ideas such as launcher updates with rollback and provider capability adapters; do not fork.
- **Light process.** Typecheck, lint, format and tests in CI. No plan validators, evidence ledgers or gates.
