# Engineering guide

How Ariadne's code is shaped, and how we keep it that way. The aim is a codebase where a change lands in one place, a bug has one obvious home, and a newcomer (person or agent) finds both quickly.

`pnpm check` enforces everything it can (see [Checks](#checks)). The rest is judgement: the independent review holds every pull request to this guide, and the daily retrospective and the weekly code health review look at code health as a whole.

## Architecture

### Processes

A background **host** owns all data, AI calls and agent runs; every screen is a **client** that talks to it over one typed RPC API (see `AGENTS.md`). The desktop app has two more processes of its own: the Electron **main** process (windows, updates, the computer) and the **renderer** (the UI, sandboxed, no Node). Code never crosses a process line by import; it crosses it as a message defined in `packages/contracts`.

| Package              | May import                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------- |
| `packages/contracts` | `zod` only. Every process shares it, so it stays pure.                                       |
| `packages/editor`    | contracts                                                                                    |
| `packages/database`  | contracts only, no Node: the pure database rules the host and the app share.                 |
| `apps/host`          | contracts (tests may also use the editor)                                                    |
| `apps/desktop` main  | contracts; never the renderer or the host's code                                             |
| desktop renderer     | contracts, editor, database, types from main, and the pure modules main shares (`theme.ts`…) |

### Feature modules

Code is grouped by what the app does (pages, tasks, projects, runs, comments, search, AI, updates, capture), not by kind of file. A feature that has grown past two or three files gets its own folder:

```
apps/host/src/tasks/
  store.ts          ← root files are the module's interface
  rpc.ts
  mcp.ts
  placement/        ← subfolders are private to tasks/
    order.ts
    order.test.ts
```

- **Root files of a feature folder are its interface; anything in a subfolder is private.** Other code imports only the root files. A module can expose several small entry files instead of one `index.ts` that re-exports everything; avoid such barrels.
- Feature folders live directly under a module root: `apps/host/src/`, `apps/desktop/src/`, `apps/desktop/src/renderer/`, and each package's `src/`.
- No import cycles.
- Most of the code is still flat (one folder per app). Features move into folders one at a time, through backlog issues, when no other thread is working on them. New features of more than two files start in their own folder.

### Deep modules

A module (a function, a file, a folder) is **deep** when a lot of behaviour sits behind a small interface, and shallow when its interface is nearly as complicated as what it does. Prefer deep ones.

- **Deletion test.** Imagine deleting the module. If its complexity reappears in every caller, it earns its keep; if it only moves, it was a pass-through.
- **The interface is the test surface.** Test a module the way its callers use it. If a test has to reach past the interface, the module probably has the wrong shape.
- **One adapter is a hypothetical seam; two make a real one.** Add an interface for swapping implementations only when there are two (production and a test stand-in count). The `Embedder` and `ModelFactory` seams are good examples.
- **Accept dependencies, don't create them.** Pass clocks, stores, fetchers and models in; tests hand in fakes.

### Domain rules live in one place

We borrow the useful core of domain-driven design and skip the ceremony.

- **One language.** Names in code match the words in [glossary.md](glossary.md) and in the UI: a task is a `Task`, an epic is a task with `kind: 'epic'`, a run is an agent run. When a new concept appears, name it once and add it to the glossary.
- **Rules sit with the data they protect.** A store (`TaskStore`, `PageStore`, …) owns its tables and every rule about them. A rule several processes must agree on goes in contracts as a pure function, like `placementProblem`, so the host, the app and agents refuse the same things.
- **Adapters stay thin.** RPC handlers, MCP tools and views validate input, call the store or the host, and shape the answer. They hold no business rules. If two adapters need the same logic, it belongs in the store.
- **Types for concepts.** Give a recurring concept its own type (a branded id, a union of states) instead of a bare string or a cluster of fields that always travel together.

### The renderer

Views are plain TypeScript and DOM, no framework. Each view is made by a `createXView(options)` function that returns a small interface (`show`, `hide`, `dispose`…). Keep the state logic (filters, ordering, diffing, what to show) in pure functions next to the view and test those; keep the DOM layer thin. Build elements with `el()`, `button()` and `option()` from `apps/desktop/src/renderer/dom.ts`; never write another copy of them. A view that asks the host for data takes one `latestAnswer()` (`renderer/latest-answer.ts`) per kind of request, so an answer that lands after a newer request, a write to the same list or the view closing changes nothing; lint refuses a request counter written by hand (`++sequence`, `const mine = ++loads`). A list that can grow past a few hundred rows (the page tree, the task list, table and board columns, the calendar's No date list, the inbox, the run list, conversations) draws its rows through `createVirtualList` (`renderer/virtual-list/`), which draws only those in view; reach other rows through its `reveal`, not `querySelector`, space rows with a margin on the row itself (it measures that, not a `gap`), and `dispose` a list you throw away. The full-app benchmark (see [Speed](#speed)) times them in a large workspace. Every colour and size comes from `theme.css` tokens. Styles live in one sheet per feature in `apps/desktop/src/renderer/styles/`, listed in `styles/index.css` in cascade order (later sheets win ties); a new view adds its own sheet rather than growing another.

### Plugging a feature in

A feature plugs into the app from its own module and adds one line to each list; the central files stay as they are.

- **Host.** The feature exports a `xFeature(context: HostContext): HostFeature` that builds its services from the shared stores (`workspace.ts`), returns its RPC handlers, tells clients about its changes through `context.clients`, and says what to do when a client leaves or the host stops. It lives next to the feature's handlers: `<feature>-rpc.ts` or `<folder>/rpc.ts`, or the feature's own module when that is small. It adds one line to `startFeatures` in `features.ts`. `server.ts` only collects the handlers; the compiler still checks that every method in contracts has one.
- **IPC.** The feature declares its channels and its part of `window.ariadne` in a `*-channels.ts` module (`xApi(ipc)`), and adds one line to `BRIDGE_PARTS` in `ipc.ts`. The main side registers its handlers in the feature's own module. A host method the renderer may call goes in `RENDERER_METHODS`.
- **Views.** A view that takes the page's place declares its sidebar row and root as a `MainViewSpec` and registers through `createMainViews` (`main-view.ts`), which also gives it an Open command in the palette. One that needs only the shell is a `MainViewPlugin` in `views.ts`; its sheet goes in `styles/index.css`. `renderer.ts` and `index.html` stay the same. A developers' view (the component gallery) is `rowless`, opening only from its command, and sits in `views.ts` behind `ARIADNE_DEV_BUILD`, which `build.mjs` sets false when packaging; nothing at its modules' top level may have effects, or esbuild keeps it in the shipped app (the packaging build refuses that).
- **Settings.** Every setting the user can change has a home in the Settings page (`renderer/settings/`). A feature declares a `SettingsSection` (`settings-section.ts`) in its own module, with an id, a label, one of the groups in `SETTINGS_GROUPS` and a `mount` that draws its fields, and adds one line to `SETTINGS_SECTIONS` (`settings/sections.ts`). The section gets a palette command (`Open Settings: <label>`) and can mark itself while it needs the user (`attention`). Open a section from elsewhere with its id (`openSettings('agents')`) rather than drawing the setting a second time. A section that opens a dialog closes it in its part's `hide`.
- **Tips.** A feature can teach its quicker ways through a `Tip` in `renderer/tips/registry.ts`, shown when an action the feature reports with `didAction` (`tips/actions.ts`) says it would help, and learned when the user does what it says. Commands run by their key report `key:<id>` on their own, and sidebar rows `row:<name>`.
- **Commands.** Anything else the palette should run is a `Command` the feature adds to `shell.commands` from its own module (`commands/registry.ts`); a command key goes on the command, not in a `keydown` listener of its own, so the palette and the shortcut sheet show it.

## Writing code

- **Names say what a thing is or does**, in the glossary's words. If no honest name comes, the design is murky: fix that first.
- **Small units.** A function does one thing at one level of detail. Pass one options object rather than more than four parameters.
- **Comments say why**, not what: the constraint, the bug it avoids, the decision behind it (link the PR or lesson).
- **Errors.** Validate untrusted input at the boundary with Zod and trust it inside. Throw `RpcError` (or a subclass) with words a user can act on; log the details. Never swallow an error silently: an empty `catch` needs a comment saying why that is safe.
- **No `any`, few casts.** A cast is a claim the compiler cannot check; prefer a type guard or a Zod parse. `!` is fine only where the line above proves it.
- **No speculative generality.** No options, hooks or layers for needs that don't exist yet. No dead code, no commented-out code.
- **Duplication.** The second copy is a warning, the third is a bug: extract the shared shape and use it from all three.
- **Leave it better.** When a change touches an over-budget file or function, leave it smaller than you found it, for example by moving the part you changed into its own module.

## Tests

- Tests sit next to the code as `*.test.ts` and describe behaviour through the module's interface, not its internals. A good test survives a refactor that keeps behaviour.
- Expected values come from an independent source (a literal, a worked example, the issue), never recomputed the way the code does it.
- Use stand-ins at real seams (an in-memory database, a fake model, a fake Claude Code) rather than mocking your own internals. No test touches the network or a real outside address.
- When a module is deepened, replace the old tests of its parts with tests at the new interface; don't keep both.
- A bug fix starts with a test that fails without the fix.
- Tests should be quiet: a passing run prints no stack traces or warnings.
- Most test files share a worker with the files run before them (see Checks), so a file must not lean on starting fresh. Module-level state that a test changes is keyed by what it depends on (`git.ts` looks programs up per PATH), a fresh in-memory database comes from `openDatabase(':memory:')`, and `vitest.setup.ts` puts back environment variables, the working folder, timers, spies and the page (its listeners, nodes and storage) after each file. A file that mocks a module (`vi.mock`) gets a fresh worker of its own; nothing else needs marking. Timers, observers and sockets a file leaves open are not cleaned up for it: close what you open. The sets are worked out when Vitest starts, so in watch mode restart it after a file starts mocking a module.
- A test that checks code is quick times it with `typicalMs` or `typicalMsAsync` (`test-fixtures/timing.ts`): one warm-up call, then the median of several. One timed call fails whenever a busy CI machine pauses the worker, so lint refuses a budget on one (`expect(performance.now() - started).toBeLessThan(…)`, `Date.now()` too). Build anything that caches its answer inside the timed function, or the median times the cache. Pick a budget a few times the usual time, to catch a blow-up such as a lost index or a quadratic loop; the absolute budgets for the app live in the speed check (`pnpm check:slow`, see [Speed](#speed)).
- Wait for events, never for a fixed time. A wait sized for real programs (a shutdown grace period, a pause after a link) is an option the test sets small, not a sleep in the test.

## Checks

`pnpm check` (`scripts/check.mjs`) runs every check at once and prints each as it ends, with its time; failures come last, whole. It takes under two and a half minutes on a four-core machine.

| Check          | What it enforces                                                                                                                                                                                                                                                                                                     |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| typecheck      | Strict TypeScript, including `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` (`pnpm typecheck`).                                                                                                                                                                                                         |
| lint           | ESLint with type-aware rules: unawaited promises, unsafe `any`, impossible conditions, non-exhaustive switches, `innerHTML`, `==`, request counters written by hand in the renderer; function size and complexity.                                                                                                   |
| import rules   | dependency-cruiser (`.dependency-cruiser.cjs`): the package table above, feature-module interfaces, no cycles, no Node in the renderer, no undeclared dependencies (`pnpm lint:imports`).                                                                                                                            |
| dead code      | knip (`knip.json`): no unused files, exports, exported types or dependencies. Drop the `export` of what only its own file uses, and delete what nothing uses (`pnpm knip`).                                                                                                                                          |
| file budgets   | File sizes (`scripts/file-budgets.mjs`, `pnpm budgets`).                                                                                                                                                                                                                                                             |
| migrations     | The schema files and `apps/host/drizzle` agree: numbers run on with none taken twice or skipped, every file is in the journal with a snapshot and a later date, `drizzle-kit check` passes and `drizzle-kit generate` makes nothing (`apps/host/src/db/migration-check.ts`, `pnpm --filter @ariadne/host db:check`). |
| pinned actions | Every GitHub Action a workflow runs is pinned to a full commit SHA with its version in a comment (`scripts/pinned-actions.mjs`).                                                                                                                                                                                     |
| format         | Prettier, with its cache (`node_modules/.cache/prettier`), so a second run reads only changed files.                                                                                                                                                                                                                 |
| tests          | Vitest, all but the slow suites (`pnpm test`).                                                                                                                                                                                                                                                                       |
| guide          | The user guide builds and its links resolve (`pnpm guide:build`).                                                                                                                                                                                                                                                    |

Lint runs as three processes, for the host, the desktop app and the rest, since each builds the types of only what it lints. The short checks run at a lower priority and fill the gaps left by the long ones (the tests, typecheck and the two big lint runs).

`pnpm check:slow` runs the suites that build a big workspace (the speed check and the benchmark's seeding, `SLOW` in `vitest.config.ts`). CI runs it on every pull request as its own job beside the check. Run it yourself when you change what they cover: the host's hot paths (see [Speed](#speed)) or the benchmark.

`vitest.config.ts` splits the tests into sets. Files that run in Node (`node`) and files that draw a page in happy-dom (`page`) share their worker's modules (`isolate: false`), since loading the app's modules afresh for each file took longer than most tests; see Tests above for what that asks of a test. Files that mock a module (`isolated`) each get a fresh worker. A test may take up to 15 seconds, since the other checks run beside it.

### Budgets

| Budget                | Limit                                     |
| --------------------- | ----------------------------------------- |
| Lines per source file | 600 (tests 1,200, CSS 800)                |
| Lines per function    | 120, not counting blank and comment lines |
| Complexity            | 15 per function                           |
| Nesting depth         | 4                                         |
| Parameters            | 4; pass an options object instead         |

Code that already broke a budget or a newer lint rule when it was added is listed, so `pnpm check` passes today, but those lists only ever shrink:

- `file-budgets.json` holds each over-budget file's size. It may shrink, never grow.
- `eslint-suppressions.json` counts the old lint problems per file and rule. A new problem in the same file and rule fails.

Any edit that makes a listed file smaller, or fixes a listed problem, needs `pnpm budgets:update` (about 30 seconds), which lowers both lists; `pnpm check` fails until you run it, so the gain is locked in. `pnpm budgets` also compares both lists with the branch's base on `main` and fails on any new entry or higher number, so they cannot be used to get a check to pass; a file Git sees as renamed (moved with its content mostly unchanged) keeps its entries under its new path. After a rebase that conflicts in either list, take `main`'s version and run `pnpm budgets:update` again. If a change cannot fit a budget, split the code; if a rule is wrong for a case, change the rule in a pull request that says why. An `eslint-disable` comment must name its rule and give a reason after `--` (lint checks both).

## Speed

Ariadne must stay fast in a big project (epic #651). `node scripts/benchmark/run.mjs`, run under a display (`xvfb-run` on Linux), builds the app with its bundled host (`build.mjs --package`), so the host starts as it does in the installed app and not from its sources, which Node takes about a second longer to load; then it seeds a workspace of that size through the host's own stores (10,000 pages, 10,000 tasks, 5,000 images, 1,000 runs, linked folders of 150,000 and 20,000 files, mail, a calendar and a database of 5,000 rows with 20 properties; the sizes live in `apps/host/src/benchmark/sizes.ts`), then opens the app and times start, every view, the search palette, finding a file, typing, scrolling, an agent's changes, and the database's table opened, filtered, sorted, scrolled, 1,000 of its rows changed at once and shown as a board, and reads the app's memory and idle CPU in the tray once its window is gone (`scripts/benchmark/tray.mjs`). The linked folders' files hold code, so the host reads their text in the background from the start while all of that is timed; afterwards it reports how long that first read of the 150,000-file folder took, times search inside its files and reports the index's size. It prints one line per budget, writes a JSON report (`--report`) and compares it with an earlier one (`--compare <file or folder>`). It takes about 15 minutes and exits with 1 when a budget is missed.

- `pnpm check:slow` runs the host's side of it, and CI runs that on every pull request (`apps/host/src/benchmark/speed.test.ts`): it seeds a smaller workspace (`CHECKED_WORKSPACE` in `sizes.ts`; the long page, the long run and the 150,000-file folder at full size), then times the calls behind the budgets (lists, the long page, search by word and by meaning, run events, finding a file, searching inside files, a change) with loose limits, each the median of several warm calls (a change is made and undone in rounds, so every timed round does the same work; #1145), and checks how much each sends, so a call or change event that sends a whole list again fails. Every check runs while the host reads the big folder's text for the first time, which takes minutes, so the search inside files is timed over the part read so far. Keep it under 30 seconds.
- **Memory and leaks** (#1087). `pnpm check:slow` also runs a host leak check (`apps/host/src/benchmark/leak.test.ts`): two windows' worth of connections list, search, open pages and runs, change a task and a page and close, 35 times, and the check fails when the heap's objects keep growing by more than 16 KB a round after the first five. It reads only the heap spaces that hold objects: compiled code keeps growing for many rounds as V8 optimises, which is not a leak. The full benchmark reads each app process's memory by kind and the window's JavaScript heap after the tours against budgets, and in the second app it starts runs a leak tour that opens every view, three pages and the database 24 times and fails when the window's heap keeps growing after the first eight, noting the main process's and the host's growth beside it (`scripts/benchmark/memory.mjs`). The tray's memory is read after those rounds, once main has given back its free JavaScript heap: V8 does that on its own 15 to 35 seconds after the window is destroyed, and a reading before it looked like a 100 MB leak in main (#1113). Both tell a leak from a cache with `steadyGrowth` (`benchmark/growth.ts`): growth must show in both halves of the rounds, so a cache that fills once does not count. `--compare` calls memory that grew by more than a quarter "bigger".
- **Speed before memory** (Thomas, 2026-12-12). When speed and memory trade off, choose speed: a cache, an index kept in memory or a view kept alive that keeps an action within its budget is right, as long as it is bounded (a size cap, or dropped when its view or workspace closes). Memory budgets catch growth without a bound and leaks, not a cache sized for speed. Raise a memory budget, with the numbers in the PR, before you slow something down to fit it.
- The daily quality review runs it on `main` and keeps the reports (see [quality-review.md](quality-review.md)), so memory is tracked from build to build like speed.
- A change to a hot path (lists, search, change events, start, the run view) runs it before its pull request and puts the lines it changed in the PR.
- When real projects get close to the sizes, raise them in `sizes.ts`.
- A window's start sends only the host calls that draw the sidebar (`START_METHODS` in `renderer/start-queue.ts`); every other call a view makes then waits until the page tree is drawn, and Home's sections fill in after. When the wait (5 s from the start's first call) runs out instead, the window logs a `[start]` warning and a performance mark, which the benchmark counts as a miss for either start. The host answers one call after another, so a view that lists mail or runs at start holds the page tree back. Main's own loads at connect wait a few seconds for the same reason (run notices). To see what a start waits on, launch with `--trace-startup` and `--trace-startup-format=json`.

## Review

Every pull request gets an independent review from a fresh Claude that sees only the diff, the issue and the repository's docs. It reports on two separate axes and never merges them:

- **Spec**: does the change do what the issue asked, all of it and nothing more? Does it meet the **Definition of finished** in `AGENTS.md`, or put what it left out in the depth epic's gap list? Is there a test for each behaviour? If it changes what a user sees or can set, does the user guide (`guide/`) say so?
- **Standards**: does it follow this guide, `AGENTS.md`'s rules and `docs/lessons.md`? It also looks for these smells and names them as judgement calls: unclear names, duplicated code (including copies of existing helpers), feature envy, data clumps, primitive obsession, repeated switches on the same type, shotgun surgery (one change spread over many files), divergent change (one file changed for unrelated reasons), speculative generality, message chains, middle men.

The author fixes what is right, says why for what is left, and records both in the PR's `## Review` section.

## Keeping it healthy

- **Mechanical before judgement.** When review finds the same kind of problem twice, prefer a check over a rule: an ESLint rule, a dependency-cruiser rule or a test. Only what no tool can judge goes into this guide.
- **Refactors are backlog work.** A cleanup too big for the PR at hand becomes an issue labelled `feature` and `tech debt`, with a size and an `Areas:` line, ranked by how much it unblocks. Splitting a file that many threads touch goes near the top, since shared large files hold the factory back.
- **Watch the numbers.** The retrospective tracks the suppression count, the files over budget and the largest files from day to day; they should only go down. The weekly [code health review](code-health-review.md) measures more (casts, long functions, flat folders, unused exports, copied code, test time, bundle sizes) with `node scripts/code-health.mjs`, keeps each week's numbers in `docs/code-health/`, and files the fixes for what moved the wrong way.
