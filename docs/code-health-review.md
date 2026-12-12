# Weekly code health review

Many threads merge pull requests into Ariadne every day, each reviewed on its own. Problems that no single pull request causes build up between them: a module boundary that wears thin, the third copy of a helper, a view that grows one closure at a time, a dependency nobody uses. Once a week Claude steps back, measures the code as a whole, compares it with last week and files the refactors and structural fixes that keep the code easy to change. The goal is that the implementation improves along with the features: the measures below trend the right way week on week.

The scheduled task "Ariadne code health review" runs this every Thursday at 05:13 Brussels time, on a fresh checkout of `origin/main`. It never builds features; the factory builds what it files.

## What the other runs already cover

- The **daily quality review** ([quality-review.md](quality-review.md)) looks at the app and skims the day's diffs. It no longer rotates through architecture: this review covers it.
- The **daily retrospective** reads the process: cycle times, CI, review findings per PR, and the budget totals day to day. This review reads the code itself and turns the retrospective's Standards findings into structural fixes.
- The **weekly security check** ([security-review.md](security-review.md)) owns secrets, advisories and the attack surface. This review looks at dependencies for health (unused, outdated, duplicated), and passes a vulnerable one it notices to the security labels.

## 1. Prepare

1. `git fetch origin` and work from a clean checkout of `origin/main`. Read `AGENTS.md`, [engineering.md](engineering.md), `docs/lessons.md` and the newest report in `docs/code-health/`.
2. List open issues labelled `tech debt`, and those closed since the last review, so nothing is filed twice and fixed work is checked.
3. Install and build: Node 24, `pnpm install --frozen-lockfile`, then `node build.mjs --package` in `apps/desktop` (it bundles the host too, so its size counts).

## 2. Measure

1. Run the tests with a timing report: `pnpm test --reporter=json --outputFile=<tmp>/vitest.json`.
2. Run `node scripts/code-health.mjs --tests <tmp>/vitest.json --out docs/code-health/<date>.json --compare <last week's json>`. It prints each measure beside last week's and marks with `!` each one that went the wrong way. It counts:

| Measure                         | What it is                                                                                                     | Healthy direction |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------- |
| `budgets.overBudgetFiles`       | Files listed in `file-budgets.json`                                                                            | down              |
| `budgets.suppressions`          | Old lint problems in `eslint-suppressions.json`                                                                | down              |
| `size.filesOverWatch`           | Source files over 450 lines (budget 600): the next ones to split                                               | down              |
| `size.functionsOverWatch`       | Functions whose body spans 80 lines or more, blank and comment lines included (nested ones count on their own) | down              |
| `types.castsPer1k`              | `as` casts (not `as const`) per 1,000 source lines                                                             | down              |
| `types.nonNullPer1k`            | `!` assertions per 1,000 source lines                                                                          | down              |
| `types.anyCount`, `tsIgnores`   | `any` written out; `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`                                             | down (stay at 0)  |
| `types.eslintDisables`          | `eslint-disable` comments                                                                                      | down              |
| `modules.flatFiles`             | Top-level files in the host, main and renderer roots, not yet in feature folders                               | down              |
| `deadCode.*`                    | Unused files, exports and dependencies (knip, configured in `knip.json`)                                       | down              |
| `duplication.percent`, `clones` | Copied code over 70 tokens outside tests (jscpd)                                                               | down              |
| `tests.testLinesPerSourceLine`  | Test lines per source line                                                                                     | up                |
| `tests.durationSeconds`         | Wall time of `pnpm test`; compare only on the same machine size                                                | down              |
| `tests.testMs`                  | Sum of every test's own time, steadier across machines                                                         | down              |
| `tests.slowTests`               | Tests over 2 seconds                                                                                           | down              |
| `bundle.*Kb`                    | Built main, renderer and host bundles                                                                          | down per feature  |
| `migrations`, `dependencies`    | Context for the rest                                                                                           | none              |

3. Run `pnpm -r outdated` and `pnpm audit` and note what is a major version or more behind and anything with an advisory.
4. For start time, read the newest benchmark report in `/mnt/project-files/benchmark/` (the quality review runs it); don't run it again.

## 3. Read the code

Numbers point; reading decides. Cover each of these every week, deepest where the numbers moved:

1. **Boundaries and layering.** `pnpm lint:imports` passes, so look for what it cannot see: business rules in an RPC handler, MCP tool or view instead of a store; main-process code the renderer reaches through IPC for logic that belongs in the host; contracts holding more than schemas and shared pure rules; a feature module whose root files have become a wide interface.
2. **Duplication.** Read jscpd's largest clones and look for near-copies it misses: helpers with different names doing the same thing (`grep` for the verbs), a second picker, dialog or list built by hand instead of the shared one, the same switch over a type in several places.
3. **Size and tangle.** The largest files and longest functions, the files most pull requests touched since last week (`git log --since=… --name-only`), and the entries in the two budget lists. A renderer view written as one long closure is the usual case: say how to split it (its state into pure functions, its parts into modules).
4. **Dead code.** knip's unused files, exports and dependencies (`pnpm check` keeps these at 0, so a number above it means `knip.json` ignores too much), and code behind a setting or flag nothing sets any more.
5. **Dependencies.** Unused or duplicated packages (two libraries for one job), packages far behind, and packages with advisories. A vulnerable package the app ships is filed with the `security` label too.
6. **Type safety.** Where casts and `!` cluster, a missing type guard or Zod parse at a boundary, bare strings standing for ids or states that deserve their own type.
7. **Tests.** The slowest tests and whether they wait for time instead of events; flaky tests (a CI run on `main` retried or failed since last week: `gh api 'repos/thomasmuys/ariadne/actions/runs?branch=main&created=>=<date>&per_page=100' --jq '.workflow_runs[] | select(.run_attempt > 1 or .conclusion == "failure") | .html_url'`, then read which test failed); tests that reach past a module's interface; behaviour with no test (a store method, a migration, a parser loop).
8. **Conventions.** Spot-check a few files from the week's merges against [engineering.md](engineering.md) and `AGENTS.md`: names in the glossary's words, `el()` from `dom.ts`, `latestAnswer()`, settings in Settings, errors as `RpcError`, empty `catch` blocks with a reason.
9. **Migrations.** Every migration since last week read against the lessons on drizzle-kit (foreign keys, `ON DELETE`, rebuilt tables and their triggers and views), tested from old rows (`migrationsBefore`), and listed in [data.md](data.md). `drizzle-kit check` passes and `drizzle-kit generate` makes nothing new.
10. **Build size and start.** Which bundle grew and why (a new dependency, a module the renderer loads at start that could wait), and whether start time moved in the benchmark.
11. **Lessons.** Read the lessons added to `docs/lessons.md` since last week, and the "Rules that keep coming up" in `AGENTS.md`. A kind of mistake that keeps coming back usually needs a shared helper, a type or a check, not another lesson: file that fix.

## 4. File issues

- File at most 5 issues a week, the ones that make the next features easiest, plus one for any vulnerable package. Merge related findings; keep the rest in the report under **Deferred** for a later week. Skip anything an open issue already covers.
- Prefer a fix that stops the problem from coming back: a check in `pnpm check` (an ESLint or dependency-cruiser rule, a test, a budget) alongside the cleanup, whenever a tool can judge it.
- Each issue has a goal-style title in plain words, what is wrong with the numbers or files that show it, a `**Done when:**` line a builder can verify, a `Follows #N.` line if needed and an `Areas:` line (see `AGENTS.md`), and ends with the usual Generated by Claude Code footer.
- Labels: `feature`, one `size: S|M|L`, `review`, and `tech debt`, or `bug` for something that is wrong today (`security` too where it applies). A large refactor is split into parts that each ship alone.
- Rank, as for any `review` issue: re-read `backlog/rank` and place each new issue without changing the order of the others. A `bug` goes right before the first issue in `order` that is open, not parked and not `in progress`; `tech debt` right after the third such issue, in the order filed. Keep `parked` and `pinned` as they are, write with the document's version and touch only the new ids. A refactor that unblocks parallel work may then move higher as an engineering reorder under the Rank rules in `AGENTS.md`.

## 5. Report

1. Write `docs/code-health/<date>.md` beside the measures: a table of the measures with last week's and this week's values, what moved and why, the issues filed with one line each, **Deferred** findings, and what last week's issues changed. Keep it under a page.
2. Add any lasting lesson to `docs/lessons.md`, and sharpen this file when the review taught something about itself.
3. Open one small pull request on a `docs/code-health-<date>` branch with the report, the measures and those edits, and take it through the usual steps (independent review, `pnpm check`, CI, squash-merge).
4. If anything was filed, run the view refresh in `/mnt/project-files/factory-view/REFRESH.md`.
5. Post one short message to Thomas: the measures that moved, the issues filed with links and where they landed in the queue, or one line saying the code held steady.
