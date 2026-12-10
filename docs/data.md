# How Ariadne stores data

Where every piece of Ariadne's data lives, in what form, who owns it, what a backup holds and what leaves the computer. It describes the code as of migration 0043. The user guide has the short version: [Where your data lives](../guide/reference/data.md). When a change adds a table, a file or a new place data goes, update this page in the same pull request.

## The three processes

| Process                     | Owns                                                                                                                                                                                                                | Code                        |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| **Host** (Node)             | The workspace database, page and task documents (Yjs), search, search by meaning, AI calls, agent runs and schedules, mail (IMAP/SMTP), calendar fetches, link previews, backups, the RPC server and the MCP server | `apps/host`                 |
| **Desktop main** (Electron) | Windows, web tabs and their sessions, the OS-encrypted mail secret, small preference files in Electron's `userData`, the updater, serving stored files and artifacts to windows through custom schemes              | `apps/desktop/src`          |
| **Renderer** (each window)  | The UI. An open page or task description lives as a Yjs document in memory and is sent to the host as updates; view preferences live in the window's `localStorage`                                                 | `apps/desktop/src/renderer` |

The host is its own process, run on the Node inside Electron (`ELECTRON_RUN_AS_NODE`). On Windows it runs from a copy of the install folder in `%LOCALAPPDATA%\ariadne-host\<version>-<build>`, so an update can replace the app while agent runs go on. Clients never open the database: every read and write goes through the host's typed RPC (`packages/contracts`, validated with Zod) over a WebSocket on `127.0.0.1`. Agents reach the same data over MCP on `127.0.0.1:47701`, and each assistant answer through Codex or an ACP agent gets a short-lived MCP endpoint on a random port. Every port is on `127.0.0.1`: nothing listens beyond this computer.

## The data folder: `~/.ariadne`

`%USERPROFILE%\.ariadne` on Windows. `ARIADNE_DATA_DIR` overrides it (tests and end-to-end runs). The host creates it with mode `0700` on macOS and Linux; Windows ignores modes, and a home folder there is private to its user by default.

| Path                                     | What it is                                                                                                                                                                                |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workspace.sqlite`, `-wal`, `-shm`       | The whole workspace: one SQLite file in WAL mode, attachments included                                                                                                                    |
| `host.json`                              | The running host's URL, its per-launch connection token and its process id (mode `0600`). Removed when the host stops                                                                     |
| `mcp-token`                              | The lasting bearer token agents send to the MCP server (mode `0600`). Delete it and restart to get a new one                                                                              |
| `models/`                                | The search-by-meaning model (`Xenova/paraphrase-multilingual-MiniLM-L12-v2`, 8-bit), downloaded once from Hugging Face and run locally. Not downloaded when `ARIADNE_SEMANTIC_SEARCH=off` |
| `worktrees/`                             | Git worktrees of queued agent runs, each on its own branch. Removed when the run is accepted or discarded                                                                                 |
| `workspace.sqlite.restore`               | A checked backup waiting to be swapped in at the next host start. Only there between **Restore** and the restart                                                                          |
| `before-restore/workspace-<time>.sqlite` | The workspace as it was before each restore. Every start keeps the newest three (and the one `before-restore/last` names) and deletes older ones (`pruneSetAside`)                        |

## The workspace database

SQLite through `better-sqlite3`, with Drizzle as the query layer. `openDatabase` (`apps/host/src/db/index.ts`) sets `journal_mode = WAL`, `foreign_keys = ON` and `busy_timeout = 5000`, then applies pending migrations. The schema is split over `apps/host/src/db/*-schema.ts` files; `schema.ts` is the core.

### Migrations

`apps/host/drizzle/0000_init.sql` to `0043_browser_history.sql`, 44 in all, generated by `pnpm db:generate` and read by hand (drizzle-kit gets some foreign keys wrong; see `docs/lessons.md`). Drizzle's migrator applies the missing ones at every host start, in one transaction, and records them in `__drizzle_migrations`. Packaged builds ship the folder next to the bundled host (`ARIADNE_MIGRATIONS_DIR`). Two things are not in Drizzle's schema: `0002_search.sql` is hand-written (FTS5 table and its triggers), and the `semantic_vectors` table (sqlite-vec) is made by the host at start, since it needs the extension loaded. A restore refuses a backup that has more migrations than the running build knows.

### `secure_delete` and `VACUUM INTO`

The live file runs with SQLite's default `secure_delete = OFF`: deleted rows leave their bytes in free pages until SQLite reuses them, and only deleting files for good runs `VACUUM` on the live file. `withSecureDelete` (`db/secure-delete.ts`) turns it on around work that must leave no copy:

- **Removing the old API keys.** Migration 0038 drops `provider_keys`. When a workspace still has that table, `openDatabase` turns `secure_delete` on for the whole migration run, then overwrites every free page with zeros (`wipeFreePages` in `db/forget-keys.ts`, cheaper than a VACUUM) and checkpoints the WAL. Copies in `before-restore/` get the same treatment at every start (`forgetSetAsideKeys`).
- **Clearing browser history.** **Clear** in History deletes with `secure_delete` on and writes the WAL back. Visits dropped by the 90-day limit are not zeroed.
- **Deleting files for good.** **Delete forever** in the File archive deletes with `secure_delete` on, then runs `VACUUM` on the live file, so it shrinks, and writes the WAL back (see [Files in pages](#files-in-pages)). This is the only `VACUUM` of the live file.
- **Backups.** A backup is written with `VACUUM INTO`, which copies only what the tables hold now: no free pages and no stale bytes from deleted or changed rows reach the backup folder (see [Backups](#backups)).

### Tables

| Area              | Tables                                                                                                                                                 | Notes                                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Workspace         | `workspace_meta`                                                                                                                                       | Key/value settings and counters (list below)                                                                  |
| Projects          | `projects`, `project_folders`                                                                                                                          | A project's name, icon, order and default AI. Linked folders are paths only; Ariadne never copies their files |
| Pages             | `pages`, `page_docs`, `page_versions`, `page_links`, `task_mentions`, `comments`, `daily_notes`, `page_search` (FTS5), `live_pages` (view)             | See [Pages](#pages)                                                                                           |
| Files             | `files`, `link_previews`                                                                                                                               | See [Files in pages](#files-in-pages)                                                                         |
| Tasks             | `tasks`, `task_docs`, `task_labels`, `task_label_links`, `task_blocks`, `time_entries`, `sprints`, `custom_fields`, `task_field_values`, `saved_views` | See [Tasks and boards](#tasks-and-boards)                                                                     |
| Sidebar           | `favourites`, `recent_items`                                                                                                                           | Starred and recently opened pages, tasks and conversations                                                    |
| Search by meaning | `semantic_items`, `semantic_chunks`, `semantic_vectors` (sqlite-vec)                                                                                   | Each page's and task's text split into passages, with one vector per passage                                  |
| Assistant         | `conversations`, `conversation_messages`, `reply_changes`, `artifacts`                                                                                 | See [Conversations](#conversations-and-the-assistants-changes)                                                |
| Agent runs        | `agent_runs`, `agent_run_events`, `agent_run_files`, `run_schedules`                                                                                   | See [Agent runs](#agent-runs-and-schedules)                                                                   |
| Mail              | `mail_accounts`, `mail_messages`                                                                                                                       | See [Mail](#mail)                                                                                             |
| Calendars         | `calendars`, `calendar_events`, `calendar_event_notes`                                                                                                 | See [Calendars](#calendars)                                                                                   |
| Browser           | `browser_visits`, `bookmarks`                                                                                                                          | See [Browser](#browser)                                                                                       |

`workspace_meta` keys: `backups.folder` (the backup folder's path), `ai.localServer` (the local model server's address; it may not carry a user name or password), `connections.names` (names given to AI connections), `ai.removedKeys` (set by 0038 for a one-time notice), `memory_page`, `daily_notes_parent`, `meeting_notes_parent`, `next_task_number`, `runs.queueLimit`, `improve.project`, `improve.folder`, `improve.docs`, and index versions (`search.body_version`, `links.version`, `semantic.model`).

## Pages

- **Tree.** `pages` holds each page's title, icon, parent, position, project, template flag and times. Content is not there.
- **Content** is a Yjs document, the same model the Tiptap editor edits through `y-prosemirror`. `page_docs` keeps one merged Yjs state per page as a blob. A window loads that state, edits it locally and sends small Yjs updates; the host merges each into the stored state (`PageStore.applyUpdate`) and passes it to other windows. Edits from the assistant and agents arrive the same way, so open editors stay live and can undo them.
- **Chips are ids.** Links to pages, tasks, conversations and mail, comment anchors and artifact embeds are nodes or marks that carry ids, not titles. `page_links` and `task_mentions` are rebuilt from those chips on every save so backlinks are one query.
- **Markdown is generated, not stored.** `toMarkdown` (`apps/host/src/markdown/write.ts`) writes a page's Yjs state as Markdown on demand, with chips showing current titles. Agents (MCP), the assistant and runs read pages this way, and Markdown they send is parsed back into Yjs. There is no Markdown copy on disk and, today, no export of pages to `.md` files.
- **Search.** `page_search` (FTS5, accent-insensitive, prefix indexes) holds each page's title and plain text; triggers keep titles in step and the host fills the text on save. Search by meaning embeds passages in the background with the local model.
- **History.** `page_versions` keeps whole Yjs states with a snapshot of each, the author (`user`, `ai` or `agent`) and, for a restore, which version it brought back. A version is saved once editing pauses for 60 seconds, and before an AI or agent change lands on unsaved work, so every such change can be taken back. The newest 100 versions per page are kept. Task descriptions have no history.
- **Trash.** Deleting a page sets `trashed_at` on it and every page inside it; nothing is erased. Pages trashed more than 30 days ago are deleted for good at start and hourly; **Delete forever** and **Empty trash** do it at once. Deleting for good removes the page's content, versions, comments and links by cascade; its files go to the File archive (next section).
- **Comments** live in `comments`; the passage they are on carries a `comment` mark with the thread id in the Yjs document, so it follows edits.
- **Memory** for the AI is an ordinary page whose id is `memory_page` in `workspace_meta`.

## Files in pages

Every file in a page (pasted images, PDFs, sound, video, anything else) is a blob in the `files` table, inside the workspace file: no separate folder. The same bytes keep one row (unique `sha256`), and the type always comes from the bytes, never the name. An image stored in one call is at most 5 MB; any file is at most 25 MB (`MAX_UPLOAD_BYTES`), sent in 4 MB parts since one WebSocket message is capped at 8 MB. Main serves files to windows from `ariadne-file:` URLs. **Open** copies a file into `Opened files` in `userData` (emptied at every start), marked as downloaded so the OS treats it with care, and hands it to its app. Link cards keep the fetched preview in `link_previews` (reused for 7 days) and its image in `files`.

**Nothing deletes a file on its own.** A file nothing refers to any more is listed in the **File archive** (`files.archive`, `apps/host/src/files/archive.ts`) until the user deletes it for good (Thomas, 2026-12-10). A file counts as used while any value in any table holds its id: `files/references.ts` reads every row of every ordinary table but `files` itself, as text or as the raw bytes of a blob, and looks for UUIDs, also inside long base64 runs (the assistant's undo records keep Yjs updates in base64). That covers pages in the tree and in the trash, kept versions, task descriptions, conversations and their undo records, artifacts, link previews and whatever a later feature stores, without knowing their formats. Yjs writes each string in one piece, so an id in a page's state shows up whole, and a false match only keeps a file. A file whose bytes were stored again (pasted once more, which gives back the same id) in the last 10 minutes of this run is left out, since the page edit that uses it may still be on its way. Link previews last fetched more than 30 days ago are dropped each time the archive is listed; a card fetches its preview again after 7 days anyway, and the image it shows is in the page itself.

**Delete forever** (`files.deleteForever`) checks the references again in the same transaction as the delete and keeps any file in use again, deletes with `secure_delete` on, then runs `VACUUM` and checkpoints the WAL, so the bytes are gone from the live file and it shrinks. It is refused while a backup is being taken or a restore prepared (`Backups.working`). Both the listing and the delete read the whole workspace on the host's thread, and `VACUUM` rewrites it, so a very large workspace pauses the host for that long; when `VACUUM` fails (a full disk) the answer says so (`compacted: false`) and the space stays free inside the file, already zeroed. Older backups, workspaces a restore set aside in `before-restore/`, and a copy opened with **Open** (in `Opened files`, until the next start) still hold the file.

## Tasks and boards

A board is not stored on its own: it is the tasks of a project (or all tasks) grouped by `status` (`todo`, `doing`, `done`) and ordered by `position` within each status. `tasks` holds title, number (`T-<n>`, from the `next_task_number` counter, never reused), priority, due day, epic or task, parent, project, sprint, done time and the repeat rule as JSON. Descriptions are Yjs documents in `task_docs`. Labels, blockers (`task_blocks`), time entries (one running timer at most), sprints, custom fields (per project, values as JSON) and saved views (layout, filters, sort and columns as JSON) each have their own table. **Deleting a task erases it at once**: tasks have no trash.

## Conversations and the assistant's changes

The Assistant view and the panel beside a page share the same tables. `conversations` holds each one's title and who answered last; `conversation_messages` holds each question and answer as text, the pages and tasks the answer read (`reads`), facts it suggested remembering (`memory`) and any error. `reply_changes` records every change an answer made: the kind (`page-created`, `page-edited`, `task-updated`, `artifact-created`, `comment-added` and so on), the item, a one-line summary, and the **undo** as JSON. For a page edit that is a reverse Yjs update computed when the edit was made, which merges with anything edited since, the way the editor's own undo does; for a task update it is the fields before and after, so undo leaves alone what changed since. `undone_at` marks an undone change. Conversations stay until the user deletes them.

`artifacts` holds the small HTML pages the assistant and agents make, as text, with a flag set once the user lets one reach the web. Pages embed an artifact by its id.

## Agent runs and schedules

`agent_runs` keeps each run: project, task, folder, agent (`claude`, `codex`, `gemini`, `antigravity`), model, permission mode, status, the agent's session id (which replies resume), error, cost, branch, worktree and base commit for queued runs, review state and pull request link. `agent_run_events` keeps everything that happened as JSON, capped per event (an agent's message at 50,000 characters, a tool's input or result at 4,000, so a run that reads whole files keeps only a glimpse). `agent_run_files` lists the files a run wrote or edited. **There is no way to delete a run**; deleting its project or task only unlinks it. `run_schedules` holds scheduled runs (prompt, agent, model, repeat, time of day in local time, next run as UTC, last run).

A run works in the user's own folder, or for a queued run in a worktree under `~/.ariadne/worktrees`. The agent program keeps its own session history in its own folder, since replies resume the session. The assistant's answers through Claude Code and Codex, and mail triage and drafts, run without a saved session (`persistSession: false`, `ephemeral`).

## Mail

One IMAP account. `mail_accounts` keeps the server, port, user name, SMTP server, sign-in kind (app password or Microsoft) and the inbox's `UIDVALIDITY`. `mail_messages` keeps the **newest 500 inbox headers**: sender, subject, date, Message-ID, read in Ariadne, plus what Ariadne adds: the triage label, the AI's one-line summary, the reply draft being written, and when a reply was sent. Bodies are fetched from the server when opened and only the last 20 are held, in memory. The inbox is opened read-only, so reading in Ariadne does not mark mail read on the server. The inbox is checked every 5 minutes. Disconnecting deletes the account, its stored messages and the secret.

The **secret** (app password, or a Microsoft account's refresh token) never reaches the workspace: main encrypts it with Electron's `safeStorage` (DPAPI on Windows, the Keychain on macOS, the secret service on Linux) into `userData/mail-password` (on Linux without a secret service, Chromium may fall back to a built-in key that only obscures it; the code checks `isEncryptionAvailable()`, not the backend), and hands the host what it needs on each connect. For Microsoft that is a short-lived access token, renewed by main; the host holds it in memory only.

## Calendars

Calendars are subscriptions to ICS links. `calendars` keeps the **link** (a secret address in practice: it reads the calendar for anyone who has it), name, colour, last sync and any problem. `calendar_events` keeps each calendar's occurrences from 120 days back to 400 days ahead, replaced on every fetch, for offline use. `calendar_event_notes` links an occurrence to its meeting note page, apart from the events so it outlives a fetch. The host fetches every calendar 15 seconds after start and every 30 minutes.

## Browser

Open tabs are not reopened at the next start. What Ariadne keeps:

- **History** is in the workspace (`browser_visits`): one row per visit with the profile, address, title and time, recorded by main for the user's own tabs only (never a tab an agent opened, even in the user's profile). A reload or a quick return merges into the last visit. Kept 90 days and at most 20,000 visits; **Clear** forgets the last hour, day or all of a profile's history; deleting a profile clears its history.
- **Bookmarks** are in the workspace too (`bookmarks`), one list for every profile.

- **Profiles** are persistent Electron partitions: Personal is `persist:browser`, others `persist:browser-<id>`. Each holds its cookies, site storage and cache on disk under `userData/Partitions/`. The profile list is `browser-profiles.json`. Deleting a profile clears its storage.
- **Zoom** per site and profile in `browser-zoom.json` (sites at 100% are not kept).
- **Downloads** go to the folder chosen in Settings (kept in `browser-downloads.json`) or the system's Downloads folder. The list of downloads is kept in memory for the session only.
- **Agent tabs** use the profile `AGENT_TABS_PROFILE` names (`apps/desktop/src/browser-tabs/profiles.ts`). **Today that is the Personal profile, the user's signed-in one**: agents see the same sign-ins. A separate signed-out `agent` profile exists and is one line away. Agent tabs are marked, can only close their own tabs, and cannot download.
- **Web embeds** in pages share one persistent session of their own, `persist:web-embeds`, apart from every profile.
- **Artifacts** run in `artifacts` or `artifacts-web`, which are in-memory sessions, from an opaque origin with no storage.

## Files in Electron's `userData`

`%APPDATA%\Ariadne` on Windows, `~/Library/Application Support/Ariadne` on macOS, `~/.config/Ariadne` on Linux.

| File or folder                                                                   | What it holds                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `window-state.json`                                                              | The main window's size, place, maximised and full screen                                                                                                                                                                                                                                                  |
| `theme.json`                                                                     | Light, dark or follow system                                                                                                                                                                                                                                                                              |
| `quick-capture.json`                                                             | The quick capture hotkey                                                                                                                                                                                                                                                                                  |
| `run-notices.json`                                                               | Whether agent runs send desktop notifications                                                                                                                                                                                                                                                             |
| `browser-profiles.json`                                                          | Browser profiles                                                                                                                                                                                                                                                                                          |
| `browser-zoom.json`                                                              | Zoom per site and profile                                                                                                                                                                                                                                                                                 |
| `browser-downloads.json`                                                         | The download folder                                                                                                                                                                                                                                                                                       |
| `mail-password`                                                                  | The mail secret, encrypted by the OS                                                                                                                                                                                                                                                                      |
| `update-trial.json`, `update-trial.json.log`, `rolled-back.json`, `last-version` | The updater's trial of a new build, the rollback watchdog's log, and the version last started (Windows builds)                                                                                                                                                                                            |
| `Opened files/`                                                                  | Copies of page files opened with their app; emptied at start                                                                                                                                                                                                                                              |
| `Local Storage/`                                                                 | Each window's `localStorage`: task view layout, filters, columns and the Tasks calendar layout, shown saved views, sidebar collapsed, last page and project, last AI choice, last opened run, when Home was last left, the last capture, the agent for Improve, tips, What's new seen, setup guide hidden |
| `Partitions/`                                                                    | Browser profiles' and web embeds' cookies, storage and caches                                                                                                                                                                                                                                             |

Other Chromium folders (caches, GPU cache, crash state) sit there too. On Windows, `%LOCALAPPDATA%` also holds `ariadne-host\` (the host's runtime copies, old ones pruned), `ariadne-rollback\` (the last installer known to start) and electron-updater's download folder.

## Secrets

| Secret                                       | Where                                                                                                                                                                                                                                                      |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mail app password or Microsoft refresh token | `userData/mail-password`, encrypted with `safeStorage`; see [Mail](#mail) for the Linux caveat                                                                                                                                                             |
| Microsoft access token                       | Host memory only                                                                                                                                                                                                                                           |
| Host connection token                        | `~/.ariadne/host.json`, plain, user-only; new at every launch, deleted from the environment once read so child processes don't inherit it                                                                                                                  |
| MCP token                                    | `~/.ariadne/mcp-token`, plain, user-only; lasts until deleted                                                                                                                                                                                              |
| Calendar links                               | `calendars.url` in the workspace file, plain; left out of backups                                                                                                                                                                                          |
| AI sign-ins                                  | Never in Ariadne. Each tool keeps its own: Claude Code in `~/.claude` or the OS keychain, Codex in `~/.codex`, Gemini CLI in `~/.gemini`, Antigravity CLI in the system keychain (Windows Credential Manager) with settings in `~/.gemini/antigravity-cli` |
| AI API keys                                  | None. Ariadne once kept them as plain text in `provider_keys`; migration 0038 dropped the table and zeroed the free pages, and copies in `before-restore/` are scrubbed at start                                                                           |

Ariadne never reads an AI tool's credentials. It only asks whether it is signed in (`claude auth status`, Codex's `account/read`, Gemini CLI's saved login file and settings, Antigravity CLI's settings) and refuses to start a tool that would sign in with a key. It also removes key variables (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `CODEX_API_KEY`, `GEMINI_API_KEY` and others, and cloud switches such as Bedrock and Vertex) from every tool's environment.

## Backups

**What.** One file per day, `ariadne-YYYY-MM-DD.sqlite`, in the folder chosen in Settings › Data › Backups; the newest 7 are kept and other files in the folder are never touched. The host checks a minute after start and then hourly whether today has one.

**How.** SQLite's online backup writes a full snapshot (calendar links included) to an `ariadne-backup-*` folder in the OS temp folder, deleted afterwards, while the host keeps working. The calendar links in that snapshot are emptied, then `VACUUM INTO` writes the clean copy, which is copied into the backup folder as a `.partial` file and renamed when complete. A snapshot that cannot be cleaned never reaches the folder.

**Included.** Everything in the workspace file: pages with their history and comments, every file in pages, tasks, conversations and their undo records, artifacts, agent runs and their logs, schedules, mail headers with triage summaries and drafts, calendars (without links) and their cached events, browser history and bookmarks, and the settings in `workspace_meta`.

**Not included.** Calendar links; anything in `userData` (window and view preferences, browser profiles with their cookies and sign-ins, the mail secret); `models/`, `worktrees/` and `before-restore/`; the AI tools' sign-ins; the files in projects' linked folders. **Backups are not encrypted**: anyone who can read the backup folder can read the workspace.

**Restore.** **Restore…** checks the backup (`quick_check`, that it is an Ariadne workspace, that this build knows all its migrations), copies it next to the workspace as `workspace.sqlite.restore` and restarts the host. The next start moves the current file (with its WAL) into `before-restore/`, gives the restored file the current calendar links, swaps it in, deletes all but the newest three copies in `before-restore/` and migrates it. A restore is refused while agents are at work. A calendar only the backup has (a restore on a new computer) comes back without its link and asks for it.

## Updates and the changelog

Installed Windows builds check the public GitHub releases of `thomasmuys/ariadne` with electron-updater, without a token, and download the whole installer only on a click. Before installing, windows save their edits and the host is asked to stop once agent work is done (an hour at most). A new build runs on trial; if it fails to start, the rollback watchdog reinstalls the last good one. The changelog (`apps/desktop/src/renderer/whats-new/changelog.json`) is written at build time from each pull request's `## What's new` section and ships inside the build: Settings › What's new fetches nothing. Help ships the user guide inside the build too.

## What leaves the computer

Ariadne has no telemetry, crash reporting or accounts of its own. Data goes out only here:

| Destination                                                                            | What goes                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anthropic, OpenAI or Google, through Claude Code, Codex, Gemini CLI or Antigravity CLI | Assistant questions with the Memory page, the page open beside the panel, and pages and tasks the answer reads; mail text for triage, and for a reply draft the message with the Memory page and related workspace passages (Claude Code or the local server); everything an agent run reads or is told in its folder |
| A local model server                                                                   | The same as the assistant sends, to the address in Settings (usually this computer)                                                                                                                                                                                                                                   |
| The mail servers                                                                       | IMAP and SMTP sign-in and mail; Microsoft's sign-in page for Outlook accounts                                                                                                                                                                                                                                         |
| Calendar servers                                                                       | A fetch of each ICS link every 30 minutes                                                                                                                                                                                                                                                                             |
| Web sites                                                                              | Link cards: the host fetches a pasted link's page and preview image (public addresses only). Browser tabs, web embeds and artifacts allowed on the web load sites directly                                                                                                                                            |
| DuckDuckGo                                                                             | Text typed in the browser's address bar that is not an address                                                                                                                                                                                                                                                        |
| Agents connected over MCP                                                              | What an outside agent reads from the workspace goes to that agent's own AI company                                                                                                                                                                                                                                    |
| Hugging Face                                                                           | One download of the search-by-meaning model                                                                                                                                                                                                                                                                           |
| GitHub                                                                                 | Update checks and installer downloads (Windows builds); accepting a run as a pull request pushes its branch and opens the PR with `gh`; a task's code links search pull requests with `gh` in projects whose folder has a GitHub remote                                                                               |

## Wiping or moving Ariadne

To keep everything, copy these while Ariadne is closed (or use a backup for the workspace alone):

- `~/.ariadne/workspace.sqlite` with its `-wal` and `-shm` files: your whole workspace.
- The app's `userData` folder, for preferences, browser profiles and sign-ins. The mail secret in it only opens for the same user on the same computer; on another one, sign in to mail again.
- Your calendar links, which backups leave out.

To remove every trace, quit Ariadne (and make sure no `ariadne-host` process is still finishing agent work), uninstall it, then delete:

- `~/.ariadne` (workspace, `before-restore`, model, worktrees, tokens).
- `userData` (`%APPDATA%\Ariadne`, `~/Library/Application Support/Ariadne` or `~/.config/Ariadne`).
- On Windows, `%LOCALAPPDATA%\ariadne-host`, `%LOCALAPPDATA%\ariadne-rollback` and the updater's folder in `%LOCALAPPDATA%`.
- The backup folder you chose, and any copies your NAS or cloud keeps of it.
- Optionally the `ariadne` MCP entry in each agent's settings, and the AI tools' own folders if you no longer use them.
