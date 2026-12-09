# Lessons

What we learned from reviews, CI failures and reverts. Read this before starting work; promote anything that keeps coming up to `AGENTS.md`. Add a lesson to the end of the section it fits. Git merges this file with the `union` driver, so after a rebase check it for duplicated or misplaced lines.

## Environment

- The repo needs Node 24 (`engines` and `.node-version`); pnpm refuses to install on older Node. If the machine has an older default, use a local Node 24 binary on `PATH` rather than bypassing `engines`.
- pnpm skips Electron's install script, so a fresh clone has no Electron binary. Before an end-to-end run, run `node install.js` inside the resolved `electron` package folder. Playwright for those runs lives in the machine's global modules (`NODE_PATH=/opt/node22/lib/node_modules`). (PR for #339 build)
- `better-sqlite3` ships prebuilt binaries for Linux, macOS and Windows, so no native build step is needed for Node. Electron will need its own rebuild.

## Host, processes and data
- Node ESM ignores `NODE_PATH`. A `.mjs` script that needs the global Playwright loads it with `createRequire('/opt/node22/lib/node_modules/')('playwright')`, and `_electron.launch` needs `executablePath` set to the workspace's `electron` package (`require('electron')` from `apps/desktop`). (Quality review, 2026-12-09)

## Host and sockets

- Every `ws` socket needs an `'error'` listener. Without one, a single oversized or malformed frame from any client crashes the whole host. (PR #300 review)
- Bind the host's port before opening the database, so the port works as a single-instance lock and a second host never migrates a live database. (PR #300 review)
- Windows has no SIGTERM for child processes: a host started by the desktop app must also stop on IPC `disconnect` or a `shutdown` message. (PR #300 review)
- Put a `type` discriminator on wire messages from the start; adding one after clients ship is painful. (PR #300 review)
- Register IPC and signal handlers before any `await` in a process entry point; a parent can leave or ask to stop during startup. (PR #300 review)
- Tests that close a connection mid-write can see 1006 instead of the expected close code on Windows; assert on what matters (the host survives). (PR #300 review)
- Delete secrets passed through the environment right after reading them, or every child process inherits them. (PR #302 review)
- A process that removes a shared file on shutdown must check the file is still its own; a successor may already have replaced it. (PR #302 review)
- On Windows, connecting to a closed loopback port takes 1-2 s to fail, not milliseconds. Test retry logic with an endpoint that rejects, and wait for events instead of sleeping a fixed time. (PR #303 review)
- A launcher that may start a child must first return the child it already owns; a slow health check otherwise forks a second one. Cap repeated failed starts and surface the reason. (PR #303 review)
- Launch-only environment variables (`ELECTRON_RUN_AS_NODE`, paths for the packaged layout) must be deleted after reading too; children inherit them and an Electron app started later would run as plain Node. (PR #305 review)
- Keep a page's edits in memory until the host confirms them. Switching pages or losing the host must not drop the only copy. (PR #307 review)
- A counter like `dirty` that is read inside the send callback still counts that send. Report "saved" from a hook that runs after the flush loop ends. (PR #307 review)
- Drizzle has no FTS5 support: write a `--custom` migration for the virtual table and triggers, and use `db.$client` for the queries. Quote every user word before it reaches `MATCH`, or FTS5 syntax in the input becomes an error. (PR #308 build)
- A host that fetches URLs for the user must check the address inside the connection's own name lookup (a `lookup` option), not with a separate `dns.lookup` first, or DNS rebinding gets past it. Check literal IPs before connecting, on every redirect hop, and treat IPv4-mapped IPv6 (`::ffff:7f00:1`) as private. (PR #311 review)
- Never run a lazy `[\s\S]*?` regex over a large untrusted page: an unclosed tag repeated thousands of times takes seconds and blocks the host. Use `indexOf` and cap the slice. (PR #311 review)
- Every loop in a hand-written parser must consume at least one line or character on each pass, whatever the input. A fallback branch that can match nothing turns into an endless loop on the first input it cannot read, and the host hangs. (PR #317 review)
- A hung Node process still accepts TCP connections (the kernel does that), so a WebSocket to it sits in "connecting" forever. Give the opening handshake its own timeout. Before killing a process that missed pings, check it once more with a fresh call: a laptop waking from sleep misses pings too. Kill a hung process with SIGKILL, since its SIGTERM handler never runs; that includes the shutdown path on quit. Cap automatic restarts, or a host that hangs on every start is killed forever. (PR #318 review)
- Every `ws` socket, test sockets included, needs an `'error'` listener. On Windows a killed peer resets the connection, and an unhandled error fails the run. (PR #318 review)
- A store that emits change events from inside its own transaction still emits too early when another service wraps several store calls in one outer transaction: a later failure rolls back what clients already heard about. Hold the events until the outer work returns (`PageStore.hold`). Copy a page from what the user sees: save pending edits before asking the host to copy. (PR #366 review)
- In-memory state that a database transaction relies on (a pending timer, a cache) must change only after the transaction commits. Clearing it inside the transaction loses it when a later step throws and the writes roll back. (PR #365 review)
- A restore that replaces a whole page must first keep everything not yet in a version, the same person's edits included. A rule like "save only when someone else changes it" is right for edits and wrong for restores. (PR #365 review)
- drizzle-kit drops `ON DELETE` when it adds a column with a foreign key through `ALTER TABLE ADD`. Read every generated migration and fix it by hand. Never let it rebuild a table that others reference: the migrator runs in a transaction where `PRAGMA foreign_keys=OFF` does nothing, so dropping the old table cascades into its children. (PR for #333 build)

## Desktop app and views

- Electron fires `before-quit` before windows get `close`: save renderer state from `before-quit` first, then stop the host connection. Found by quitting right after typing in an end-to-end run. (PR #307 build)
- When a server response replaces local items, keep fields the user is still editing and hasn't saved yet (a page title mid-rename). (PR #307 build)
- A server reply to an older call can carry stale fields. Merge only the fields that call changes (a move changes position, not title). (PR #307 end-to-end run)
- A search-as-you-type list must handle Enter before the latest results arrive: run the pending search and choose from its results, never from the list on screen. (PR #308 review)
- Office apps put a picture next to the real content on the clipboard. Treat a paste as an image only when it carries no text. (PR #309 review)
- Electron sends element fullscreen through the permission request handler. A handler that denies everything also breaks fullscreen in embedded players. (PR #310 review)
- Once the host pushes changes, anything that reacts to them can run in the middle of the user's own async work. A refresh that auto-opens a page must not run while an open is in progress, or it cancels the page the user just clicked. (PR #313 review)
- Desktop windows share one host connection, so the host never tells one window about another's change. The main process has to pass those on itself. (PR #313)
- In Electron, `did-start-navigation` fires before `will-navigate`, even for navigations `will-navigate` then blocks. Clean up a window's state on `did-navigate` or `destroyed`. (PR #315 review)
- Don't save an inline-edited field on `change` if the list can redraw while the user types. A redrawn `<input>` whose value was set in code never fires `change`, so the edit looks saved but is lost. Save on `blur` and Enter whenever the value differs from the stored one. (PR #356 review)
- Only the user's own actions may switch views. A background refresh that opens a page must not pull the user out of another view they are in. (PR #356 review)
- Hiding a field with a key (Escape) skips the save its `blur` would do, because the guard that checks what is open has already changed. Store the typed value before hiding. (PR #359 review)
- Closing something that is still loading must cancel the load too, or it shows up later in a hidden view nobody looks at. (PR #359 review)
- A search that merges two sources should still show one when the other fails. (PR #359 review)
- A search that takes short handles like `T-1` must match the whole handle, not a substring, or it also finds `T-10` to `T-19`. Report what a store call actually changed (its return value), not what was asked: a move to where a task already is changes nothing. (PR #358 review)
- A view that holds off redraws during a drag must end the drag from more than the card's own `dragend`: listen on the document too, or one lost event freezes the view. On drop, aim at the card the marker showed (by id), since the cards on screen can be older than the data. (PR #361 review)
- An optimistic move that the host refuses must be undone and said out loud, not only reloaded quietly: screen reader users already heard it succeed. (PR #361 review)
- A window that only some features need (quick capture) gets its own short allow-list of host methods, kept as a pure function with a test, not inline in the IPC handler. (PR #362 review)
- A global hotkey can already belong to another app. Tell the user when registering fails; a `console.warn` is invisible in the packaged app. (PR #362 review)
- When a reused window shows kept text again, put the cursor at the end rather than selecting it, or the first keystroke replaces it. (PR #362 review)
- A view that refreshes on host events must also refresh after changes its own window makes: the host and main never echo a window's change back to it. (PR #363 review)
- An optimistic toggle must survive an older answer that lands after the click. Keep pending changes with the request that sent them and apply them over any earlier answer, instead of writing a placeholder into the list. (PR #363 review)
- Hide hover-only buttons with `opacity`, not `visibility`: `visibility: hidden` also hides them from screen readers. (PR #363 review)
- Restoring the caret after a redraw must skip inputs without one: `setSelectionRange` throws on a checkbox, and the throw stopped the task list from ever sending the move. Only the real app showed it; the unit test now focuses the checkbox first. (PR for #322, app run)
- A chip that shows data loaded separately (tasks in a page) must tell "not loaded yet" from "deleted", or every launch shows its chips as deleted for a moment. Load that data alongside the page, not after it. (PR #364 review)
- When two sources update the same cached list (a fetch and a view's own changes), every write must bump the fetch's sequence number, or an older fetch lands last. (PR #364 review)
- A view that loads a list and the chosen item separately needs a separate sequence counter for each. With one shared counter, a list refresh cancels the item that is still loading and the view sticks on "Loading…". (PR #365 review)
- A popover that cancels on `focusout` must ignore the window losing focus (`document.hasFocus()`), or switching apps to copy a link closes it. After it closes, only take focus back if it is not already somewhere else. (PR #367 review)
- Saving a field on `blur` and redrawing when the host answers can replace the button the user is pressing on the way out, and the click is lost. Hold redraws while a pointer button is down in the view, and redraw after the click. Found by an end-to-end run that typed a due date and then clicked a card. (PR for #330, app run)
- A popup that sends changes for one item and can be reopened on another must keep its in-flight state per item. One shared counter, reset on open, goes negative when the first item's answer lands and the next click overwrites the item with stale data. (PR for #330 review)
- Under a filter, a task the user just edited or created must stay in view until the filters change; otherwise it vanishes under the keyboard and focus falls to the page. Also hold redraws while a menu or date field in the list has focus. (PR for #330 review)
- A native date input fires `change` on every valid step while a year is typed (`0002`, `0020`, `0202`, `2026`). Wait a moment before saving it, ignore implausible years, and save at once on `blur` or Enter. (PR for #330 build)
- A list of checkboxes the user ticks must keep its order when one is ticked. Sorting done items to the end moves the next row under the pointer, and a quick second click ticks the wrong one. Found by an end-to-end run that ticked one subtask and saw all four done. (PR for #333, app run)
- A view grouped by a parent (board rows per epic) must build its groups from the items it shows, not from the parents that pass the filters, or a matching task under a filtered-out parent shows nowhere. A modal question must close when its view is hidden, and make the rest of the window `inert` while open. (PR #370 review)
- A slow extra source in a search-as-you-type list (search by meaning) must not hold back the fast one: show the fast results, then add the slow ones under the same sequence check. (PR #375 review)

## Editor and Markdown

- Tiptap injects a `<style>` tag unless `injectCSS: false`. Turn it off and ship the editor's core CSS in the stylesheet, so the CSP needs no `'unsafe-inline'`. (PR #307 review)
- A Tiptap node that renders a URL must allow-list its sources. A renderer loaded from `file:` treats every `file:` URL as `'self'` in its CSP, and on Windows a `file://host/` image leaks credentials over SMB. (PR #309 review)
- After replacing the line the cursor is on with an atom block, put the cursor in a paragraph after it. Otherwise the selection lands on the atom and the next keystroke replaces it. (PR #311 build)
- JavaScript `split(/\n/)` and `$` in regexes do not treat U+2028 and U+2029 as line ends, but Markdown readers and some regexes do. Split on all of them, and never paste those characters into source: write them as `\u2028` escapes. (PR #317)
- A regex anchored only at the end, like `/ {2,}$/`, is quadratic on a long run of spaces: V8 retries from every position. Use `endsWith`. Limits on untrusted input must count every level (list items, quoted blocks), not only the top level. (PR #317 review)
- Tiptap's `code` mark excludes every other mark, links included. Markdown like ``[`x`](url)`` must become plain code, and tests should load parser output through the editor schema with `node.check()`. (PR #317 review)
- A menu shown beside the editor must be closed through the editor's own state, not just hidden, or keys still go to the hidden menu. Positions saved before an `await` are stale after it: find the spot again. (PR #360 review)
- Turning selected text into something must keep whatever else is inside the selection (chips, links) and the spaces around it, and follow the range through edits made while waiting for the host. (PR #364 review)
- Whether a Yjs document changed since a saved copy: compare `Y.snapshot` values (state vector and delete set) with `Y.equalSnapshots`, not encoded update bytes. (PR #365 build)
- A suggest menu that shows nothing (no matches) must hand every key back to the editor, arrows and Escape included, or the cursor seems stuck after typing `/usr`. (PR #367 review)
- The Yjs undo manager merges changes made within 500 ms. Structural edits like moving a block need `stopCapturing()` before and after, or Ctrl+Z also takes back the typing just before them. (PR #367 app run)
- A block drop must land where ProseMirror's drop line shows it: use `dropPoint` from `prosemirror-transform`, not a midpoint of your own. (PR #367 app run)
- Parse an HTML-ish block (`<details>`) only when it is alone on its line or in a form you fully read, and only when its closing tag exists; pair openings and closings in one pass, or many unclosed ones make parsing quadratic. Escape tag text anywhere it appears, not just at a line start, and treat the line after a hard break as a line start too. (PR #369 review)
- Build one-line Markdown (a table cell) from the nodes, not by regex-rewriting the joined Markdown: `\\` + newline looks like a hard break to a regex. (PR #369 review)
- A floating toolbar placed on edits also needs a `ResizeObserver`: folding, loading images and resizing move things without an edit. (PR #369 review)

## AI and agents

- The AI SDK's `streamText` logs every error with `console.error` unless you pass `onError`. Provider errors can carry the API key and the whole prompt, so pass `onError: () => {}` and handle the `error` parts in `fullStream`. Also set `timeout`, or a stalled provider holds a chat open forever. (PR #314 review)
- A reply that the user discards (new chat, closed panel) must be detached at once, not when its cancel is confirmed, or its late events land in the next conversation. (PR #315 review)
- Any change the AI makes to a page must be undoable with Ctrl+Z. Apply it in the open editor with an origin the Yjs undo manager tracks, and call `stopCapturing()` around it so it does not merge with the user's typing. (PR #316 review)
- Once the model has tools that change data, treat everything it reads (pages, pasted text, link cards) as untrusted, cap the edits per reply, and show the user every change it made. (PR #316 review)
- Agents should add Ariadne's MCP server with `claude mcp add --scope user`, or it only works in the folder where the command ran. (PR #317 review)
- Anything the host writes for agents (Markdown, link formats) must read back the same: test `fromMarkdown(toMarkdown(x))` with awkward titles (brackets, line breaks). (PR #360 review)
- Anything an AI tool creates outside the open editor (tasks) cannot be undone with Ctrl+Z, so give it its own, lower cap per reply. (PR #358 review)
- Check an embedding model's score spread before picking a threshold. `multilingual-e5-small` scored related and unrelated text alike (0.74 to 0.85); `paraphrase-multilingual-MiniLM-L12-v2` separates them. (PR for #343 build)
- Node's `fetch` ignores `HTTPS_PROXY` unless `NODE_USE_ENV_PROXY=1`. In the cloud sandbox, a model download also needs the Hugging Face hosts allowed, including the file CDN `us.aws.cdn.hf.co`. (PR for #343 build)
- transformers.js 4.3 goes online on every load when given a `revision`, even with the files cached and `local_files_only`, so a pinned model cannot start offline. Test the offline start (no network, cache present) of anything that downloads. (PR #375 build)
- Background work started from edits must wait for a pause per item, not only before the first pass: a pass loop that takes new work straight away re-embedded a page on every pause while typing. Reuse results for the parts that did not change. (PR #375 review)
- Never free a native session (onnxruntime) while a call on it may still run; wait for calls in flight, without making shutdown wait for a download. (PR #375 review)

## Build, CI and end-to-end runs

- After hand-editing dependency versions in a `package.json`, run `pnpm install` and commit the lockfile, and check with `pnpm install --frozen-lockfile` as CI does. (PR #300 CI)
- Never `pkill -f` a pattern that also appears in the running shell's own command line; it kills the shell. Use a script file or a `[x]` bracket in the pattern. (PR #303 build)
- Check whether a native module uses Node-API before planning an Electron rebuild: better-sqlite3 does, so its prebuilt binary loads under `ELECTRON_RUN_AS_NODE` as is. (PR #303 build, revised for #299)
- Give a release workflow `contents: read` by default and grant `write` only to a publish job that never runs for pull requests. (PR #305 review)
- electron-builder's NSIS target fails with "Cannot read properties of null (reading 'channel')" when it has no publish config; give it one even if CI publishes some other way. (PR #305 CI)
- A job with an explicit `permissions` block loses every scope it doesn't list. The release-notes step reads pull requests, so it needs `pull-requests: read` as well as `contents: write`. (PR #306 CI)
- A test must never depend on a real outside address. Locally the sandbox refuses it at once; on CI the connection hangs until a timeout. (PR #311 CI)
- Xvfb has no window manager, but `xdotool key` still triggers Electron global shortcuts there, so an end-to-end run can press the real hotkey (`sudo apt-get install xdotool`). (PR #362 build)
- An end-to-end check that an agent can read a page: start the app with `ARIADNE_DATA_DIR` and `ARIADNE_MCP_PORT` set, then call `read_page` with the MCP SDK client using the token in that data folder. (PR for #341 build)
- A new slash command can take over a short query another command used to win (`/ta` now finds Table before Task). Tests that type prefixes should type enough to be unambiguous. (PR for #341 build)
- electron-updater's `quitAndInstall` starts the installer before the app quits, and Windows installers kill whatever still runs from the install folder. Save windows and stop the host first. When it cannot start the installer it only emits `error` and the app never quits, so time out and restart. Its emitter also needs an `'error'` listener even when every call's promise is handled. (#371 build)
- With a token, electron-updater treats the most recently created prerelease as the latest build, and with `private: true` a `GH_TOKEN` in the environment beats the token you pass. A re-run that re-creates an old release therefore hides newer builds: replace its files in place. (PR #374 review)
- A process the app starts with `stdio: 'inherit'` keeps the app's output pipes open after the app exits, so Playwright's `app.close()` waits until that process ends too. End-to-end runs of a host that outlives the app quit with `app.quit()` and wait for the Electron process's own `exit`. (#372 app run)
- Electron's installer stops processes by where they run from, and on Windows a child that is not `detached` is stopped with its parent (libuv's job object). A process that must outlive an update needs both a home outside the install folder and `detached: true`. (#372 build)
- GitHub answers 404, not 401, for a private repository's releases without a token, both on `github.com` and the API. (#371 build)
- An end-to-end run's `ARIADNE_DATA_DIR` holds the host's data but not the window's `localStorage` (layouts, filters, table columns): start Electron with `--user-data-dir=<fresh folder>` too, or settings from an earlier run change what a click does. Playwright's `fill` sets a date input; typed digits depend on the locale. (PR for #331, app run)
- Bundling transformers.js: it imports `sharp` at the top and throws when the import is falsy, so a stub must export a function. Run the packaged host once (`ELECTRON_RUN_AS_NODE=1 electron out/host/main.mjs`) after adding a native or bundled dependency: only that run showed it. (PR for #343 build)
- A packaged-build check that only starts the process misses lazily loaded native parts. Give the host a self-test mode that loads them and run it in the Windows build. (PR #375 review)
- Changes the task view makes (status, due dates) raise no event in the same window, so the window's own task list (chips, the daily note's lists) goes stale. Reload it when leaving the task view. A host call that creates a page can also create its parent: refresh the tree rather than pushing the one page, or the new page is an orphan the tree leaves out. (PR for #340, app run)
- Every new host method a window calls needs a line in `PageWatch.fromWindow`, or the app's other windows never hear of the change (the host skips the connection it came from). A method that changes several kinds of data, like deleting a project, must announce each. (PR for #378 review)
- Never touch the file system synchronously in the host for paths the user chose: a linked network share that is gone can block `statSync` for a long time and freeze every client. Check in the background with a timeout and cache the answer. (PR for #378 review)

## Factory process

- One thread building every feature in a row hid progress and let one stuck task block the rest. Each issue now gets its own thread, at most 2 at a time (now `maxParallel`, default 3), and the hourly run only dispatches. (2026-12-09)
- Two feature threads can touch the same files (contracts, the RPC router, the sidebar). Rebase on `main` and run `pnpm check` again right before merging, and dispatch an issue only once its `Follows` prerequisites are closed. (2026-12-09)
- Before opening a desktop PR, drive the real app once: build it, then run a Playwright `_electron` script under `xvfb-run` that clicks, types, quits and relaunches. It caught two save bugs in #295 that unit tests missed. (2026-12-09)
- The factory sat idle for about 11 hours overnight once milestone 1 ran out, waiting for Thomas to pick the next one. A ranked backlog fixes that, and the dispatcher adds 5 ideas whenever fewer than 5 unparked issues are left: never let the queue run dry. (Retrospective 2026-12-09)
- A thread waited 36 minutes on a network approval card that had vanished when its session restarted, and Thomas only found out by asking. Build against a stand-in first and say what you are waiting for in a plain message, not only on a card. (#343, retrospective 2026-12-09)
- The same-files rule held back the next issue in Thomas's order about ten times in one afternoon, mostly for the task view (`tasks-view.ts`, over 2,000 lines), `renderer.ts` or the editor's slash menu. Large shared files serialise the factory; split them by view. Every PR also appended to `docs/lessons.md`, which now merges with git's `union` driver (`.gitattributes`) so rebases don't conflict on it. (Retrospective 2026-12-09)
- The dispatcher's scheduled prompt was a copy of `DISPATCHER-PROMPT.md` and had to be re-copied after every change. It now only points at that file. (Retrospective 2026-12-09)
