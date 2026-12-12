# Weekly security check

The repository is public (since 2026-12-10), and Ariadne holds a person's notes, mail and sign-ins, runs agents and loads arbitrary web pages. Once a week Claude checks that nothing secret has leaked, that no dependency has a known hole that reaches the app, that CI and the repository settings are safe for a public repo, and that the app's attack surface has not grown a gap. The daily quality review touches security as one theme among five; this check goes deep.

The scheduled task "Ariadne security check" runs this every Monday at 05:47 Brussels time, on a fresh checkout of `origin/main`. It never builds features; the factory builds what it files.

## 1. Prepare

1. `git fetch origin` and work from a clean checkout of `origin/main`. Read `AGENTS.md`, `docs/lessons.md` and the `DECISIONS.md` entries added since the last check.
2. Read the last check's notes in `/mnt/project-files/security-review/<date>/notes.md`. They name the commit that check covered (`Checked up to`) and the findings it deferred.
3. List open issues labelled `security`, and those closed since the last check, so nothing is filed twice and fixed work is checked.

## 2. Secrets

1. Fetch everything the public can see, not only `main`: `git fetch origin '+refs/heads/*:refs/remotes/origin/*' '+refs/tags/*:refs/tags/*' '+refs/pull/*/head:refs/remotes/pr/*'`. Pull request refs keep every commit ever pushed to a PR, even after a branch is deleted or `main` is rewritten.
2. Download gitleaks from its GitHub releases into its own empty folder, check the archive against the release's `checksums.txt`, and scan every ref with secrets redacted: `gitleaks git --redact --log-opts="--all" --report-path <out>/gitleaks.json .`. Look at each hit; a real secret is a finding even if it was removed later, because the history is public.
3. List the author and committer addresses in all refs (`git log --all --format='%ae%n%ce' | sort | uniq -c`). Anything other than `noreply` addresses is personal data in public history.
4. Grep the tree for things gitleaks misses: private keys, `.env` files, tokens in test fixtures, and personal names or addresses in docs and fixtures.

## 3. Dependencies

1. Install with Node 24 (`pnpm install --frozen-lockfile`) and run `pnpm audit`. For each advisory, follow its path: a hole in something the app ships (the host's or the desktop app's `dependencies`, or anything bundled into them) is a finding; a hole in build or dev tooling matters only if it runs on untrusted input (CI builds the installer, so tooling there counts).
2. Electron: compare `apps/desktop/package.json` with the newest patch of the same major (`npm view electron dist-tags`, and the major's support window on electronjs.org). Read the release notes since the pinned version: Chromium, V8 or security backports mean an update issue, since the app renders untrusted web pages. A major that is out of support is a finding.
3. Check the same for the other packages that parse untrusted input: `sanitize-html`, `mailparser`, `imapflow`, `nodemailer`, `ws`, `ical.js`, the AI SDKs and `@modelcontextprotocol/sdk`.
4. Read the Dependabot alerts too (`gh api 'repos/thomasmuys/ariadne/dependabot/alerts?state=open'`) and check that the daily quality review filed an issue for each, and that the **Security alerts** workflow ran green all week (it files code scanning alerts; see [quality-review.md](quality-review.md), Security alerts). Secret scanning alerts are visible only to Thomas, so gitleaks (section 2) is this check's only view of leaked secrets.

## 4. CI and repository settings

1. Read every file in `.github/workflows` and `.github/scripts` changed since the last check (all of them on the first run). Look for: `pull_request_target` or `workflow_run` triggers, which run with secrets on outside code; `${{ }}` expressions from PR titles, bodies or branch names inside `run:` scripts; a `permissions` block wider than the job needs (only the publish job writes, and only on `main`); `persist-credentials` left on; secrets used in jobs that run for pull requests; third-party actions not pinned to a commit SHA; and anything that can change the installer between build and publish. Only `windows-build.yml` writes (its `publish` job); check its `if: github.ref == 'refs/heads/main'` guard still stops a `workflow_dispatch` run on a branch from publishing.
2. Read the repository's settings through `gh api`: `repos/thomasmuys/ariadne` (`security_and_analysis`), `rulesets` (the `main` rules: no force push or delete, pull requests only), and `private-vulnerability-reporting`. Some paths are refused from the cloud environment; note which, and ask Thomas to check those in the browser only when a change is needed.
3. Releases: the updater installs whatever the newest `build-*` prerelease's `latest.yml` names. Check that releases still come only from that publish job on `main`.

## 5. The app's attack surface

Read the code merged since the last check that touches any of these, and on the first check of each month read them all. Each item says what must hold.

- **Host server** (`apps/host/src/server.ts`, `mcp.ts`): binds `127.0.0.1` only; every WebSocket needs the token and an allowed `Origin`; the MCP endpoint needs its bearer token and an allowed `Host`; message sizes are capped; every socket has an `'error'` listener.
- **Connection and token files** (`token.ts`, `mcp-token.ts`): created `0600` in a `0700` folder, tokens compared in constant time, never logged.
- **Windows and IPC** (`app-windows.ts`, `preload.ts`, `ipc.ts`, `*-channels.ts`): `contextIsolation`, `sandbox` and no `nodeIntegration` on every window and view; every `ipcMain` handler checks the sender is the app's own frame; new channels validate their arguments; `shell.openExternal` only ever gets `http(s)` URLs; `openPath` only folders linked to a project.
- **Web content** (`browser-tabs/`, `embedded-views.ts`, `web-embed-views.ts`, `artifact-views.ts`, `artifact-scheme.ts`, `mail/`): each kind runs in its own session with its own permission handler (deny by default); popups are refused; a window attaches only artifact views and web embeds, with their preferences locked by `embedded-views.ts`, and those views attach nothing; artifact and mail frames keep their Content-Security-Policy and sandbox; the main window's CSP is unchanged or tighter.
- **Custom schemes** (`web-session.ts`, `artifact-scheme.ts`, `mail/scheme.ts`): `ariadne-file`, `ariadne-artifact` and `ariadne-mail` serve only what the host stores, with `nosniff`, and never a path on disk.
- **What the host fetches** (`web-fetch.ts`, clips, calendars, mail): private and loopback addresses are refused inside the connection's own lookup and on every redirect; sizes and parse depth are capped (see the Untrusted input rule in `AGENTS.md`).
- **Secrets at rest**: mail passwords and Microsoft refresh tokens stay in `safeStorage`; Ariadne stores no AI API keys at all (subscriptions only, DECISIONS.md 2026-12-10), and no table brings them back; no RPC method returns a secret; child processes (agents, the host) do not inherit secrets they do not need.
- **Agents** (`runs/`, `claude-code/`, `codex/`, `acp/`, `browser/`): runs work only in folders linked to the project, API-key variables are stripped, permission requests reach the user, and agents' web tabs and MCP tools do no more than `DECISIONS.md` says.
- **Updater and packaging** (`updates.ts`, `update-rollback.ts`, `rollback-watchdog.ts`, `good-installer.ts`, `electron-builder.yml`): reads only the public GitHub feed, downloads over HTTPS, checks the sha512 in `latest.yml` (and of a rollback installer), and installs only after the user clicks. The installer is not code-signed, so that hash shows only that the file matches the feed, not who published it: the publish job is the trust anchor (section 4). Electron's fuses: `RunAsNode` must stay on (the host runs on it); note whether the others that let local processes change the app (`EnableNodeOptionsEnvironmentVariable`, `EnableNodeCliInspectArguments`) are off, and file hardening when the risk changes.

## 6. File findings

- File at most 5 issues per run. File only real, reachable problems, each with what is wrong, how it can be reached, and how it was found. Merge related findings into one issue. Keep doubtful ones in the notes for the next check. Skip anything already covered by an open issue, and anything Thomas closed as not planned.
- Never put a working secret, an exploit that works against an installed build, or personal data in a public issue. Tell Thomas privately in the thread instead, with the steps to rotate or remove it.
- Each issue has a goal-style title, a `**Done when:**` line, a `Follows #N.` line if needed and an `Areas:` line (see `AGENTS.md`), and ends with the usual Generated by Claude Code footer.
- Labels: `feature`, one `size: S|M|L`, `review` (so the Rank rule for review findings in `AGENTS.md` applies), `security`, and `bug` for a hole in the app or CI, or `tech debt` for hardening.
- Rank, as for any `review` issue: re-read `backlog/rank` and place each new issue without changing the order of the others. A security `bug` goes right before the first issue in `order` that is open, not parked and not `in progress`; `tech debt` right after the third such issue. Keep `parked` and `pinned` as they are, write with the document's version and touch only the new ids.

## 7. Report

1. Write `/mnt/project-files/security-review/<date>/notes.md`: `Checked up to <sha>`, what was checked, each finding with its issue link, what was deferred and why, and settings that need Thomas.
2. If anything was filed, run the view refresh in `/mnt/project-files/factory-view/REFRESH.md` (with nothing filed the view has nothing new to show).
3. Post one short message to Thomas: the issues filed with links and where they landed in the queue, plus any setting only he can change (with the exact link), or one line saying the check found nothing new.
4. If the check taught something about the process, add it to this file or `docs/lessons.md` in a small pull request.
