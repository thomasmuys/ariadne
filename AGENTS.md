# Working on Ariadne

Ariadne is a personal, AI-powered workspace: projects, knowledge base, agents, and later browser, mail and calendar. See [docs/vision.md](docs/vision.md) for what it is and [DECISIONS.md](DECISIONS.md) for why it is built this way.

## Shape

A background **host** owns all data, AI calls and agent runs. Every screen is a **client** of the host over one typed API. Clients never touch the database directly.

| Path                 | What lives there                                                           |
| -------------------- | -------------------------------------------------------------------------- |
| `apps/host`          | Host service: SQLite, Yjs pages, search, AI layer, agents, RPC, MCP        |
| `apps/desktop`       | Electron client: windows, editor UI, browser tabs                          |
| `packages/contracts` | Zod schemas for everything that crosses the host/client boundary           |
| `packages/editor`    | Tiptap editor, extensions and Yjs helpers                                  |
| `docs/`              | Vision, glossary, engineering guide, design system and baseline, MCP setup |
| `scripts/`           | Repository checks run by `pnpm check`                                      |

## Commands

Node 24 and pnpm 10.

- `pnpm install`
- `pnpm check` runs typecheck, lint, import rules, file budgets, format check and tests (the same as CI)
- `pnpm budgets:update` locks in a file or lint budget you improved (it only ever lowers the numbers)
- `pnpm test` runs the Vitest suites
- `pnpm --filter @ariadne/desktop dev` builds and opens the desktop app, which starts a host if none is running
- `pnpm --filter @ariadne/desktop package` builds an installable app for the current OS into `apps/desktop/dist/`

## Conventions

- **Read [docs/design.md](docs/design.md) before changing anything a user sees.** It sets the tokens (colour roles, type, spacing, radii, elevation) and the shared patterns for buttons, fields, menus, panels, view headers and the sidebar. Use them instead of new one-off styles.
- **Read [docs/engineering.md](docs/engineering.md) before writing code.** It sets the architecture (feature modules, deep modules, thin adapters), the budgets `pnpm check` enforces, and what the review checks.
- TypeScript, strict. Anything sent between host and client is defined in `packages/contracts` and validated with Zod at the boundary.
- Heavy work (indexing, embeddings, agents, sync) runs in the host, never in the renderer.
- Tests sit next to the code as `*.test.ts`.
- Pull requests that change what the app does include a `## Try it` section with short steps for Thomas. The Windows build's release notes quote it.
- CI minutes are a monthly budget (about 100 a day). Run `pnpm check` locally and push a pull request as few times as you can: ideally once to open it and once after the final rebase. Pull requests get the Linux check only; the Windows installer is built on merges to `main`, or on demand from Actions > Windows build > Run workflow, which a PR that changes packaging or the updater runs once on its branch.
- Small pull requests, one task each. Branch names describe the work, for example `host/rpc-skeleton`.
- Record a choice that is hard to reverse as a short dated entry in `DECISIONS.md`.
- Read [docs/lessons.md](docs/lessons.md) before starting a task, and add to it when a review, CI failure or revert teaches something. Move a lesson here once it keeps coming up.
- Every pull request has a `## Review` section: what the independent review found, what was fixed and what was left as is. The retrospective counts findings from it.

## Rules that keep coming up

Reviews found each of these at least three times. Check for them before asking for a review.

- **Stale answers.** Any view that asks the host for data can get answers out of order. Give each kind of request its own sequence counter, bump it on every write to the same list, and keep pending local changes on top of any older answer. (PRs #307, #363, #364, #365, and #368 for issue #330)
- **Don't redraw under the user.** A host event or refresh must not replace an input, menu or button the user is typing in, focused on or pressing, and must not switch the view they are in. Save a field's value before anything can hide it. (PRs #356, #359, and #368 for issue #330)
- **Cancel what is closed.** Closing or leaving a view cancels its loads, closes its popovers through the editor's own state and drops late events from requests it made. (PRs #315, #359, #360, #370)
- **Untrusted input.** Text from pages, pastes, the network or the model is untrusted: no unbounded regex over it, cap sizes and depth, and every loop in a parser must make progress. (PRs #311, #316, #317, #369)
- **Sockets and emitters.** Every `ws` socket, test sockets included, and every event emitter whose errors you don't otherwise handle needs an `'error'` listener. (PRs #300, #318, and #374 for issue #371)

## Factory

Thomas sets the product direction; Claude is the team lead. It orders, builds, reviews and ships the work, and owns the result: the best app it can make, at high quality, running smoothly, with more features and fewer bugs over time. Each feature gets its own thread and pull request.

- **Ask Thomas only** about product direction (what the app should do or become), credentials or access, and steps that cannot be undone beyond normal merges. Ordering, refactors, splits and other engineering trade-offs are Claude's call: decide, act, and say what was done when it matters. A question like "Start the refactor next?" is never his to answer.

- **Backlog.** Open GitHub issues labelled `feature`, each with a `size: S`, `size: M` or `size: L` label. An issue lists its prerequisites on a `Follows #N, #M.` line, and the views and modules it will change on an `Areas:` line (for example `Areas: tasks view, task store, MCP tasks.`). The dispatcher uses `Areas` for the same-files rule; a thread that finds its issue touches more updates the line. If an issue has no `Areas` line, the dispatcher adds one from the issue text before deciding. Issues without the `feature` label (the old v0 plan) are not part of the backlog. Refactors are backlog work too: label them `feature` and `tech debt`.
- **Rank.** Thomas and Claude order the backlog in the backlog view (artifact `69223ff8-41ea-4346-9419-3a527b0b4f09`). The order lives in its database document `backlog/rank` as `{order, parked, pinned}`. Open issues missing from `order` come after it, by issue number. Parked issues are never built, and only Thomas parks or unparks. As team lead, Claude may reorder for engineering reasons: bugs, refactors that unblock parallel work, quality work, and prerequisites. The view adds every issue Thomas moves to `pinned`; Claude never moves a pinned issue and moves others around it (it keeps `pinned` as it is when writing). Quality-review issues carry the `review` label and go where Thomas chose: one labelled `bug` right before the first issue in `order` that is open, not parked and not `in progress`, any other right after the third such issue (see [docs/quality-review.md](docs/quality-review.md)). New feature issues go at the end, and the parts of a split issue go where that issue stood. Re-read `backlog/rank` right before each write, write with its version, and change only the ids being moved.
- **Ideas.** Thomas can type ideas into the view (`backlog/inbox`). The dispatcher turns each into an issue with the `feature` and `size:` labels, a short description, a **Done when** line and a `Follows` line if it has prerequisites, an `Areas` line, appends it to `order` and removes it from the inbox. When fewer than 5 unparked issues are left, it appends 5 ideas grounded in `docs/vision.md` the same way.
- **Settings.** The factory is controlled from the same view, in `backlog/settings`: `maxParallel` (how many issues may be `in progress` at once), `paused` (start nothing new from the queue; running work finishes) and `startNow` (issue numbers to start at the next check). Missing fields mean 3, `false` and `[]`. `maxParallel`, `paused` and `startNow` are Thomas's: `maxParallel` is how much he wants to spend at once (he set it to 1 on 2026-12-09 to limit usage), `paused` is his stop button, and `startNow` his override. Claude never changes them; it may suggest a change. To write (the dispatcher removing started ids from `startNow`), re-read `backlog/settings`, change only those ids, keep the rest, and write with its version; on a conflict, re-read and retry. To start an issue sooner, Claude moves it up in `order`; it never starts work beyond `maxParallel`. Parts of a split issue replace that issue in its slot. Lowering `maxParallel` never stops running work; it only holds back new starts.
- **Dispatcher.** The hourly scheduled run in the factory thread only dispatches; it never builds features. It reads `backlog/settings` on every run.
  - `startNow` comes first and is Thomas's explicit pick: it starts even when `paused` or when all slots are busy, and overrides parked, `blocked` (remove that label) and the same-files rule. It still waits for prerequisites: leave such an entry in place (the view shows what it waits for). Remove closed issues from `startNow`, and remove each issue once started. To write, re-read the document, remove only those ids, keep every other field and new id as it is, and write with its version; on a conflict, re-read and try again.
  - Then, unless `paused`, it fills free slots until `maxParallel` open issues have `in progress` (issues started through `startNow` count). It takes the first issue in `order` that is open, not parked, not labelled `in progress` or `blocked`, whose prerequisites are all closed as completed, and whose `Areas` do not overlap an issue already `in progress` (parallel work on the same files mostly produces merge conflicts; such an issue waits until that work merges). An issue that waits only on this rule reserves its `Areas`: issues after it in `order` that overlap it wait too, so a refactor near the top is not overtaken by work on the same files.
  - For each issue it starts, it re-reads the labels, adds `in progress`, and asks the project coordinator to start a thread for it. A feature thread that finishes also wakes the factory thread, so two dispatches can overlap: skip any issue that already has `in progress`. An `in progress` issue whose thread is failed or stopped, or that shows no thread or PR activity for 1 hour, counts as stuck (a normal issue takes 10 to 40 minutes, about 25 on average).
  - The brief it sends names the issue, the issues running alongside with their `Areas`, and any heads-up from threads that just merged (new migrations, changed shared modules). The steps themselves live here, not in the brief.
- **Feature thread.** One thread per issue: branch, build with tests, then a cleanup pass over your own diff (reuse existing helpers instead of new copies, names in the glossary's words, no dead code, new code in the right feature module, any over-budget file you touched left smaller), `pnpm check`, drive the real app for desktop changes, open the PR (with `Closes #N` and a `## Try it` section), get an independent review from a fresh reviewer that sees only the diff, the issue and the repository's docs and reports on the two axes in `docs/engineering.md` (Spec and Standards), and fix findings. A cleanup too large for the PR becomes a `tech debt` issue (see Backlog). Then rebase on `main` (another thread may have merged), run `pnpm check`, push, wait for CI on that commit and squash-merge. An `L` issue can be split: create smaller `feature` issues chained with `Follows`, put them where it stood in `order`, close it as split and build the first part; the dispatcher hands out the rest. When stuck, replace `in progress` with `blocked`, comment why on the issue and tell Thomas. When done or stuck, run the view refresh below and tell the factory thread so it dispatches the next issue.
- **Never wait idle.** If testing needs something the cloud environment cannot reach (a model download, an outside API), build and test against a stand-in first, ask once, and keep going. Say in the PR what was only checked with the stand-in. An approval card can vanish when a session restarts, so mention the ask in a plain message too.
- **Quality review.** A daily scheduled run in the review thread looks at the app as it is (a scripted tour of every view with an accessibility scan, the `Try it` steps of recent merges, the code's health against `docs/engineering.md` and the vision) and files at most 5 high-value issues labelled `review` plus `bug`, `quality`, `design`, `accessibility`, `performance` or `tech debt`. It never builds. Steps and ranking rule: [docs/quality-review.md](docs/quality-review.md).
- **View refresh.** `/mnt/project-files/factory-view/REFRESH.md` has the steps. Run it after dispatching, opening a PR and merging.
- **Retrospective.** A daily scheduled run (06:32 Brussels time, in the retrospective thread) looks back at the factory's work since the last one, if at least 5 PRs merged: cycle time from `in progress` to merge, CI failures and reruns, review findings (each PR's `## Review` section), reverts, issues held back by the same-files rule, files most PRs touch, code health (the counts in `eslint-suppressions.json` and `file-budgets.json`, the largest files, Standards findings by kind), stuck or blocked work, and questions to Thomas. A Standards finding that recurs becomes a check in `pnpm check` where a tool can judge it, otherwise a line in `docs/engineering.md`. It writes `docs/retros/YYYY-MM-DD.md`, turns lessons that keep coming up into rules here, and fixes the process in one small PR (`docs/lessons.md`, the report, the factory rules in this file) and in the dispatcher prompt. It may reorder the backlog under the Rank rules. It never changes the claude.ai project instructions, `maxParallel`, `paused`, `startNow`, parking, pinned issues or the product direction (what the app should do); it proposes changes to those to Thomas. Its steps are in `/mnt/project-files/factory-view/RETRO-PROMPT.md`.
