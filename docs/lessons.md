# Lessons

What we learned from reviews, CI failures and reverts. Read this before starting work; promote anything that keeps coming up to `AGENTS.md`.

## Environment

- The repo needs Node 24 (`engines` and `.node-version`); pnpm refuses to install on older Node. If the machine has an older default, use a local Node 24 binary on `PATH` rather than bypassing `engines`.
- `better-sqlite3` ships prebuilt binaries for Linux, macOS and Windows, so no native build step is needed for Node. Electron will need its own rebuild.

## Host and sockets

- Every `ws` socket needs an `'error'` listener. Without one, a single oversized or malformed frame from any client crashes the whole host. (PR #300 review)
- Bind the host's port before opening the database, so the port works as a single-instance lock and a second host never migrates a live database. (PR #300 review)
- Windows has no SIGTERM for child processes: a host started by the desktop app must also stop on IPC `disconnect` or a `shutdown` message. (PR #300 review)
- Put a `type` discriminator on wire messages from the start; adding one after clients ship is painful. (PR #300 review)
- Register IPC and signal handlers before any `await` in a process entry point; a parent can leave or ask to stop during startup. (PR #300 review)
- Tests that close a connection mid-write can see 1006 instead of the expected close code on Windows; assert on what matters (the host survives). (PR #300 review)
- After hand-editing dependency versions in a `package.json`, run `pnpm install` and commit the lockfile, and check with `pnpm install --frozen-lockfile` as CI does. (PR #300 CI)
- Delete secrets passed through the environment right after reading them, or every child process inherits them. (PR #302 review)
- A process that removes a shared file on shutdown must check the file is still its own; a successor may already have replaced it. (PR #302 review)
- Never `pkill -f` a pattern that also appears in the running shell's own command line; it kills the shell. Use a script file or a `[x]` bracket in the pattern. (PR #303 build)
- Check whether a native module uses Node-API before planning an Electron rebuild: better-sqlite3 does, so its prebuilt binary loads under `ELECTRON_RUN_AS_NODE` as is. (PR #303 build, revised for #299)
- On Windows, connecting to a closed loopback port takes 1-2 s to fail, not milliseconds. Test retry logic with an endpoint that rejects, and wait for events instead of sleeping a fixed time. (PR #303 review)
- A launcher that may start a child must first return the child it already owns; a slow health check otherwise forks a second one. Cap repeated failed starts and surface the reason. (PR #303 review)
- Launch-only environment variables (`ELECTRON_RUN_AS_NODE`, paths for the packaged layout) must be deleted after reading too; children inherit them and an Electron app started later would run as plain Node. (PR #305 review)
- Give a release workflow `contents: read` by default and grant `write` only to a publish job that never runs for pull requests. (PR #305 review)
- electron-builder's NSIS target fails with "Cannot read properties of null (reading 'channel')" when it has no publish config; give it one even if CI publishes some other way. (PR #305 CI)
- Electron fires `before-quit` before windows get `close`: save renderer state from `before-quit` first, then stop the host connection. Found by quitting right after typing in an end-to-end run. (PR #307 build)
- When a server response replaces local items, keep fields the user is still editing and hasn't saved yet (a page title mid-rename). (PR #307 build)
- A job with an explicit `permissions` block loses every scope it doesn't list. The release-notes step reads pull requests, so it needs `pull-requests: read` as well as `contents: write`. (PR #306 CI)
- Tiptap injects a `<style>` tag unless `injectCSS: false`. Turn it off and ship the editor's core CSS in the stylesheet, so the CSP needs no `'unsafe-inline'`. (PR #307 review)
- Keep a page's edits in memory until the host confirms them. Switching pages or losing the host must not drop the only copy. (PR #307 review)
- A counter like `dirty` that is read inside the send callback still counts that send. Report "saved" from a hook that runs after the flush loop ends. (PR #307 review)
- A server reply to an older call can carry stale fields. Merge only the fields that call changes (a move changes position, not title). (PR #307 end-to-end run)
- Drizzle has no FTS5 support: write a `--custom` migration for the virtual table and triggers, and use `db.$client` for the queries. Quote every user word before it reaches `MATCH`, or FTS5 syntax in the input becomes an error. (PR #308 build)
- A search-as-you-type list must handle Enter before the latest results arrive: run the pending search and choose from its results, never from the list on screen. (PR #308 review)
- A Tiptap node that renders a URL must allow-list its sources. A renderer loaded from `file:` treats every `file:` URL as `'self'` in its CSP, and on Windows a `file://host/` image leaks credentials over SMB. (PR #309 review)
- Office apps put a picture next to the real content on the clipboard. Treat a paste as an image only when it carries no text. (PR #309 review)
- Electron sends element fullscreen through the permission request handler. A handler that denies everything also breaks fullscreen in embedded players. (PR #310 review)
- After replacing the line the cursor is on with an atom block, put the cursor in a paragraph after it. Otherwise the selection lands on the atom and the next keystroke replaces it. (PR #311 build)
- A host that fetches URLs for the user must check the address inside the connection's own name lookup (a `lookup` option), not with a separate `dns.lookup` first, or DNS rebinding gets past it. Check literal IPs before connecting, on every redirect hop, and treat IPv4-mapped IPv6 (`::ffff:7f00:1`) as private. (PR #311 review)
- Never run a lazy `[\s\S]*?` regex over a large untrusted page: an unclosed tag repeated thousands of times takes seconds and blocks the host. Use `indexOf` and cap the slice. (PR #311 review)
- A test must never depend on a real outside address. Locally the sandbox refuses it at once; on CI the connection hangs until a timeout. (PR #311 CI)
- Once the host pushes changes, anything that reacts to them can run in the middle of the user's own async work. A refresh that auto-opens a page must not run while an open is in progress, or it cancels the page the user just clicked. (PR #313 review)
- Desktop windows share one host connection, so the host never tells one window about another's change. The main process has to pass those on itself. (PR #313)
- The AI SDK's `streamText` logs every error with `console.error` unless you pass `onError`. Provider errors can carry the API key and the whole prompt, so pass `onError: () => {}` and handle the `error` parts in `fullStream`. Also set `timeout`, or a stalled provider holds a chat open forever. (PR #314 review)
- In Electron, `did-start-navigation` fires before `will-navigate`, even for navigations `will-navigate` then blocks. Clean up a window's state on `did-navigate` or `destroyed`. (PR #315 review)
- A reply that the user discards (new chat, closed panel) must be detached at once, not when its cancel is confirmed, or its late events land in the next conversation. (PR #315 review)
- Any change the AI makes to a page must be undoable with Ctrl+Z. Apply it in the open editor with an origin the Yjs undo manager tracks, and call `stopCapturing()` around it so it does not merge with the user's typing. (PR #316 review)
- Once the model has tools that change data, treat everything it reads (pages, pasted text, link cards) as untrusted, cap the edits per reply, and show the user every change it made. (PR #316 review)
- Every loop in a hand-written parser must consume at least one line or character on each pass, whatever the input. A fallback branch that can match nothing turns into an endless loop on the first input it cannot read, and the host hangs. (PR #317 review)
- JavaScript `split(/\n/)` and `$` in regexes do not treat U+2028 and U+2029 as line ends, but Markdown readers and some regexes do. Split on all of them, and never paste those characters into source: write them as `\u2028` escapes. (PR #317)
- A regex anchored only at the end, like `/ {2,}$/`, is quadratic on a long run of spaces: V8 retries from every position. Use `endsWith`. Limits on untrusted input must count every level (list items, quoted blocks), not only the top level. (PR #317 review)
- Tiptap's `code` mark excludes every other mark, links included. Markdown like ``[`x`](url)`` must become plain code, and tests should load parser output through the editor schema with `node.check()`. (PR #317 review)
- Agents should add Ariadne's MCP server with `claude mcp add --scope user`, or it only works in the folder where the command ran. (PR #317 review)
- A hung Node process still accepts TCP connections (the kernel does that), so a WebSocket to it sits in "connecting" forever. Give the opening handshake its own timeout. Before killing a process that missed pings, check it once more with a fresh call: a laptop waking from sleep misses pings too. Kill a hung process with SIGKILL, since its SIGTERM handler never runs; that includes the shutdown path on quit. Cap automatic restarts, or a host that hangs on every start is killed forever. (PR #318 review)
- Every `ws` socket, test sockets included, needs an `'error'` listener. On Windows a killed peer resets the connection, and an unhandled error fails the run. (PR #318 review)
- Don't save an inline-edited field on `change` if the list can redraw while the user types. A redrawn `<input>` whose value was set in code never fires `change`, so the edit looks saved but is lost. Save on `blur` and Enter whenever the value differs from the stored one. (PR #356 review)
- Anything the host writes for agents (Markdown, link formats) must read back the same: test `fromMarkdown(toMarkdown(x))` with awkward titles (brackets, line breaks). (PR #360 review)
- A menu shown beside the editor must be closed through the editor's own state, not just hidden, or keys still go to the hidden menu. Positions saved before an `await` are stale after it: find the spot again. (PR #360 review)
- Only the user's own actions may switch views. A background refresh that opens a page must not pull the user out of another view they are in. (PR #356 review)
- Hiding a field with a key (Escape) skips the save its `blur` would do, because the guard that checks what is open has already changed. Store the typed value before hiding. (PR #359 review)
- Closing something that is still loading must cancel the load too, or it shows up later in a hidden view nobody looks at. (PR #359 review)
- A search that merges two sources should still show one when the other fails. (PR #359 review)
- A search that takes short handles like `T-1` must match the whole handle, not a substring, or it also finds `T-10` to `T-19`. Report what a store call actually changed (its return value), not what was asked: a move to where a task already is changes nothing. (PR #358 review)
- Anything an AI tool creates outside the open editor (tasks) cannot be undone with Ctrl+Z, so give it its own, lower cap per reply. (PR #358 review)
- A view that holds off redraws during a drag must end the drag from more than the card's own `dragend`: listen on the document too, or one lost event freezes the view. On drop, aim at the card the marker showed (by id), since the cards on screen can be older than the data. (PR #361 review)
- An optimistic move that the host refuses must be undone and said out loud, not only reloaded quietly: screen reader users already heard it succeed. (PR #361 review)

## Factory process

- One thread building every feature in a row hid progress and let one stuck task block the rest. Each issue now gets its own thread, at most 2 at a time, and the hourly run only dispatches. (2026-12-09)
- Two feature threads can touch the same files (contracts, the RPC router, the sidebar). Rebase on `main` and run `pnpm check` again right before merging, and dispatch an issue only once its `Follows` prerequisites are closed. (2026-12-09)
- Before opening a desktop PR, drive the real app once: build it, then run a Playwright `_electron` script under `xvfb-run` that clicks, types, quits and relaunches. It caught two save bugs in #295 that unit tests missed. (2026-12-09)
