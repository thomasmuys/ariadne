# Daily quality review

Once a day Claude looks at Ariadne as it is now and files a few issues that make it better: bugs, design and interaction polish, consistency, accessibility, performance and tech debt, plus the odd feature that clearly earns its place. The goal is a better app, not a longer backlog, so each run files few issues and only ones worth building.

The scheduled task "Ariadne quality review" runs this in the review thread every day at 11:37 Brussels time. It never builds anything; the factory builds what it files.

## 1. Prepare

1. `git fetch origin` and work from a clean checkout of `origin/main`. Read `AGENTS.md` (its **Definition of finished** above all), `docs/lessons.md`, `docs/vision.md`, `docs/roadmap.md`, `docs/maturity.md` and `docs/design/VISUAL-BASELINE.md`.
2. Read the last review's notes in `/mnt/project-files/quality-review/<date>/notes.md`: findings deferred there are candidates for today.
3. List open issues (all labels) and the issues closed since the last run, so nothing is filed twice and fixed work is checked.

## 2. Look at the app

1. Install and build: Node 24, `pnpm install --frozen-lockfile`, Electron's binary (see `docs/lessons.md`), `pnpm --filter @ariadne/desktop build`.
2. Run the tour: `xvfb-run -a -s "-screen 0 1400x900x24" node /mnt/project-files/quality-review/tour.mjs <repo> <out dir> <node 24 binary>`. It creates pages, tasks, links and a 400-paragraph page, visits every view (page, slash and link menus, palette, task list, board, table, task detail, assistant panel, history, a 760 px window), quits and relaunches, and writes screenshots plus `report.txt` with an axe-core accessibility scan per view, timings and console errors. Extend the tour when a new view ships.
3. **Speed.** The tour ends with the full-app benchmark on the same build (`scripts/benchmark/run.mjs`, about 15 minutes, see [engineering.md](engineering.md#speed)). It keeps the report in `/mnt/project-files/benchmark/<date>.json` and compares it with the one from a week before (or the oldest kept, if none is that old); its lines end `report.txt`. File one `performance` issue for each budget it misses and each time it reports more than 25% slower, with the numbers and the pull requests merged since that report; skip what an open issue already covers. When its `unlike:` lines say the earlier report came from another machine, run that report's commit on this machine first and compare with that instead: cloud machines of the same size differ by half (#870). These do not count toward the 5. Mention them in the overview only when something got slower.
4. Look at every screenshot as a demanding designer would: hierarchy, alignment, spacing against the 4/8/12/16/24/32 scale, truncation, empty states, consistent controls, and whether a first-time user would understand the screen.
5. Follow the `## Try it` steps of the pull requests merged since the last run in the real app (a Playwright `_electron` script). A step that does not work as written is a bug.
6. **Guide drift.** Read the [user guide](https://thomasmuys.github.io/ariadne/) pages for the views and Settings sections the tour visited and the pull requests merged since the last run changed (`guide/`). Anything the guide says that the app no longer does or names differently, a view, setting or shortcut with no page or line in the guide, and a screenshot in `guide/public/shots/` that no longer matches the app is drift. File the drift as one `quality` issue per run (it does not count toward the 5), and note in it which merged pull request should have updated the guide.
7. **Area score** (Thomas, 2026-12-11). Take the area in [maturity.md](maturity.md) scored longest ago (the depth epic's **Score** line has the date, or the table's for an area without one; table order breaks ties). Search the web for its reference tool's current features, then use the area in the app as that tool's user would for a week's work. Check it against the Definition of finished. Update the depth epic, re-reading its body first: the score with today's date and why, **Has today**, and the gap list. File at most 3 of the top gaps as parts (they do not count toward the 5), and put any product-direction question under **Open questions** for Thomas's next card.
8. **Polish pass** (Thomas, 2026-12-10). Walk one daily flow end to end as a first-time user, from a fresh workspace and in both themes. Rotate the flow each run: capture to page to task, the assistant on a page, starting and approving an agent run, the browser and clipping, mail and calendar, settings and first start. Note every rough edge: a control that doesn't match `docs/design.md`, a raw system control, a step that needs a guess, an unclear label, a missing empty state or confirmation, jumpy layout, slow feedback. File the best of them as `design` or `quality` issues, merging small ones into one issue per view.

## 3. Look at the code

1. Skim the diffs merged since the last run for bugs the reviewer may have missed, and for repeats of anything in `docs/lessons.md`.
2. Run `pnpm check` and read its output for warnings, slow tests and noise, not only the pass/fail.
3. Check the day's merges against [engineering.md](engineering.md): copies of helpers that already exist, and business rules sitting in an RPC handler, MCP tool or view instead of a store. The weekly [code health review](code-health-review.md) measures and reads the code as a whole (boundaries, duplication, size, dead code, dependencies, types, tests, migrations, bundle size), so leave those to it unless something is broken today.
4. Look for one deeper theme per run, rotating: data safety (delete, undo, migrations, backups), robustness (host restarts, offline, errors shown to the user), performance with large data (read the benchmark's report first), and security of what the host fetches and serves. Architecture is the weekly code health review's.
5. Compare the app with `docs/vision.md` and the roadmap (`docs/roadmap.md`, the epics): what would make Thomas use it every day? A feature qualifies only when it closes a clear gap there and is not already in the backlog or an epic's plan. A gap too big for one pull request is not filed as an issue: open it as an epic labelled `epic` and `investigating`, add it at the end of `later` in `backlog/roadmap`, and mention it in the report. Thomas decides whether it moves up.

## 4. File issues

- File at most 5 issues per run, usually 2 to 4, plus up to 2 from the polish pass. If 8 or more open `review` issues have not started yet, file only bugs. Merge related findings into one issue; keep the rest in the notes for a later run.
- Skip anything already covered by an open issue or an epic's plan (search titles and bodies), and anything Thomas closed as not planned.
- Every finding belongs to a feature area. A missing capability, edge case or polish item in an area goes into its depth epic: filed as a part when it is worth building now, otherwise as a line in the epic's gap list. Bugs are filed as usual and also get the `Part of` line.
- A finding that belongs to the goal of an approved epic (one without `investigating` or `proposed`) gets a `Part of #E.` first line and a line in that epic's **Parts** (re-read the body first). For an epic still being planned, mention it in the epic's thread instead, so the plan can take it in. Rank such a part by the review rule if it is a `bug`, otherwise by the epic's place ([roadmap.md](roadmap.md)).
- Each issue has: a goal-style title in plain words; what is wrong and how it was found (view, window size, steps); a `**Done when:**` line with checks a builder can verify; a `Follows #N.` line if it needs other work first; an `Areas:` line naming the views and modules it changes (see `AGENTS.md`). End with the usual Generated by Claude Code footer.
- Labels: `feature` (marks it as backlog work the factory builds), one `size: S|M|L`, `review`, and what kind it is: `bug`, `quality`, `design`, `accessibility`, `performance` or `tech debt`. A feature idea gets no kind label.
- Rank (Thomas's rule, see `AGENTS.md`): re-read `backlog/rank`, then put each new issue in `order` without changing the order of the issues already in it. A `bug` goes right before the first issue in `order` that is open, not parked and not `in progress`. Other kinds go after the third such issue, in the order filed. A feature idea goes at the end. Keep `parked` and `pinned` (the issues Thomas moved himself) exactly as they are. Write with the document's version and touch only the new ids. Never ask Thomas where an issue should go or which engineering trade-off to make; ask only about product direction, credentials or irreversible steps.

## 5. Report

1. Write `/mnt/project-files/quality-review/<date>/notes.md`: what was checked, the area rescored and its score, the issues filed with one line each, and the findings deferred and why (and which epic's gap list holds them). Copy the screenshots and `report.txt` next to it.
2. Run the view refresh in `/mnt/project-files/factory-view/REFRESH.md`.
3. Post one short message to Thomas: the issues filed with links and where they landed in the queue, or one line saying nothing new was worth filing.
4. If the review taught something about the process, add it to `docs/lessons.md` in a small pull request.
