# Working on Ariadne

Ariadne is a personal, AI-powered workspace: projects, knowledge base, agents, and later browser, mail and calendar. See [docs/vision.md](docs/vision.md) for what it is and [DECISIONS.md](DECISIONS.md) for why it is built this way.

## Shape

A background **host** owns all data, AI calls and agent runs. Every screen is a **client** of the host over one typed API. Clients never touch the database directly.

| Path                 | What lives there                                                    |
| -------------------- | ------------------------------------------------------------------- |
| `apps/host`          | Host service: SQLite, Yjs pages, search, AI layer, agents, RPC, MCP |
| `apps/desktop`       | Electron client: windows, editor UI, browser tabs                   |
| `packages/contracts` | Zod schemas for everything that crosses the host/client boundary    |
| `packages/editor`    | Tiptap editor, extensions and Yjs helpers                           |
| `docs/`              | Vision, glossary, design baseline, MCP setup and design studies     |

## Commands

Node 24 and pnpm 10.

- `pnpm install`
- `pnpm check` runs typecheck, lint, format check and tests (the same as CI)
- `pnpm test` runs the Vitest suites
- `pnpm --filter @ariadne/desktop dev` builds and opens the desktop app, which starts a host if none is running
- `pnpm --filter @ariadne/desktop package` builds an installable app for the current OS into `apps/desktop/dist/`

## Conventions

- TypeScript, strict. Anything sent between host and client is defined in `packages/contracts` and validated with Zod at the boundary.
- Heavy work (indexing, embeddings, agents, sync) runs in the host, never in the renderer.
- Tests sit next to the code as `*.test.ts`.
- Pull requests that change what the app does include a `## Try it` section with short steps for Thomas. The Windows build's release notes quote it.
- Small pull requests, one task each. Branch names describe the work, for example `host/rpc-skeleton`.
- Record a choice that is hard to reverse as a short dated entry in `DECISIONS.md`.
- Read [docs/lessons.md](docs/lessons.md) before starting a task, and add to it when a review, CI failure or revert teaches something. Move a lesson here once it keeps coming up.

## Factory

Thomas ranks the work; Claude builds it. Each feature gets its own thread and pull request.

- **Backlog.** Open GitHub issues labelled `feature`, each with a `size: S`, `size: M` or `size: L` label. An issue lists its prerequisites on a `Follows #N, #M.` line. Issues without the `feature` label (the old v0 plan) are not part of the backlog.
- **Rank.** Thomas orders the backlog in the backlog view (artifact `69223ff8-41ea-4346-9419-3a527b0b4f09`). The order lives in its database document `backlog/rank` as `{order, parked}`. Open issues missing from `order` come after it, by issue number. Parked issues are never built. Claude never reorders: it only appends new issues at the end, or puts the parts of a split issue where that issue stood. Re-read `backlog/rank` right before each write, write with its version, and change only those ids.
- **Ideas.** Thomas can type ideas into the view (`backlog/inbox`). The dispatcher turns each into an issue with the `feature` and `size:` labels, a short description, a **Done when** line and a `Follows` line if it has prerequisites, appends it to `order` and removes it from the inbox.
- **Settings.** Thomas controls the factory from the same view, in `backlog/settings`: `maxParallel` (how many issues may be `in progress` at once), `paused` (start nothing new from the queue; running work finishes) and `startNow` (issue numbers to start at the next check). Missing fields mean 3, `false` and `[]`. Claude never changes `maxParallel` or `paused`. Lowering `maxParallel` never stops running work; it only holds back new starts.
- **Dispatcher.** The hourly scheduled run in the factory thread only dispatches; it never builds features. It reads `backlog/settings` on every run.
  - `startNow` comes first and is Thomas's explicit pick: it starts even when `paused` or when all slots are busy, and overrides parked, `blocked` (remove that label) and the same-files rule. It still waits for prerequisites: leave such an entry in place (the view shows what it waits for). Remove closed issues from `startNow`, and remove each issue once started. To write, re-read the document, remove only those ids, keep every other field and new id as it is, and write with its version; on a conflict, re-read and try again.
  - Then, unless `paused`, it fills free slots until `maxParallel` open issues have `in progress` (issues started through `startNow` count). It takes the first issue in `order` that is open, not parked, not labelled `in progress` or `blocked`, whose prerequisites are all closed as completed, and that does not change the same views or modules as an issue already `in progress` (parallel work on the same files mostly produces merge conflicts; such an issue waits until that work merges).
  - For each issue it starts, it re-reads the labels, adds `in progress`, and asks the project coordinator to start a thread for it. A feature thread that finishes also wakes the factory thread, so two dispatches can overlap: skip any issue that already has `in progress`. An `in progress` issue with no live thread and no activity for 3 hours counts as stuck.
- **Feature thread.** One thread per issue: branch, build with tests, `pnpm check`, drive the real app for desktop changes, open the PR (with `Closes #N` and a `## Try it` section), get an independent review from a fresh reviewer that sees only the diff and the issue, and fix findings. Then rebase on `main` (another thread may have merged), run `pnpm check`, push, wait for CI on that commit and squash-merge. An `L` issue can be split: create smaller `feature` issues chained with `Follows`, put them where it stood in `order`, close it as split and build the first part; the dispatcher hands out the rest. When stuck, replace `in progress` with `blocked`, comment why on the issue and tell Thomas. When done or stuck, run the view refresh below and tell the factory thread so it dispatches the next issue.
- **View refresh.** `/mnt/project-files/factory-view/REFRESH.md` has the steps. Run it after dispatching, opening a PR and merging.
