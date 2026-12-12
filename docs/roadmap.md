# Roadmap

The roadmap is the layer between [the vision](vision.md) and single issues: a short list of big features (**epics**) that Ariadne is always working towards. Each epic is built as several small `feature` issues, and each of those is a small improvement that can ship on its own.

Thomas sets the direction and orders the epics. Claude keeps the roadmap current, plans each epic, splits it into issues and orders those issues for engineering reasons (see the Factory section of [AGENTS.md](../AGENTS.md)).

Where to see it: the **Roadmap** band of the backlog view (artifact `69223ff8-41ea-4346-9419-3a527b0b4f09`), which shows live progress and lets Thomas move epics between Now, Next and Later. The list at the end of this page is a snapshot that the retrospective refreshes.

An epic here is a GitHub issue for the factory. It is not the same as an epic task inside the app.

## An epic

A GitHub issue labelled `epic` (never `feature`, so the dispatcher does not build it), written from [the epic template](../.github/ISSUE_TEMPLATE/epic.md):

- **Goal**: one sentence on what Thomas can do when it is done.
- **Why**: where it comes from (his words, the vision, a product pass).
- **Done when**: checks anyone can verify in the app.
- **Plan**: design, how it fits the app and the architecture, risks, and what was left out. #591 is the model for a full plan.
- **Open questions**: what only Thomas can answer, or what must be checked on the real tools.
- **Parts**: a checklist of its issues, `- [ ] #N Title (size)`, in build order, filed once Thomas approves the plan. Re-read the body right before ticking or adding a line, since several threads edit it.

Each part is a normal `feature` issue (size, **Done when**, `Follows`, `Areas`) with a `Part of #E.` line as its first line. An issue belongs to at most one epic. Bugs, review findings and small standalone features don't need one.

**Depth epics** (labels `epic` and `depth`) are a standing kind: one per feature area, approved by Thomas on 2026-12-11, with a score against the area's reference tool and a gap list instead of a plan. They skip Investigating and Waiting on Thomas, and their parts are filed a few at a time as the backlog needs them. See [maturity.md](maturity.md).

## States

| State             | Labels                  | What happens                                                                                           |
| ----------------- | ----------------------- | ------------------------------------------------------------------------------------------------------ |
| Investigating     | `epic`, `investigating` | Needs a plan. The dispatcher starts an epic thread for it (with `in progress` while it runs).          |
| Waiting on Thomas | `epic`, `proposed`      | The plan is in the epic, and Thomas has a card: Build it now, Build it next, Change it, Park it.       |
| Depth             | `epic`, `depth`         | Standing. Its gaps are filed as parts whenever the backlog runs low; it closes when its area scores 4. |
| Building          | `epic`                  | Its parts are filed and ranked; the factory builds them like any other issue.                          |
| Done              | closed                  | Closed as completed when its last part merges and its **Done when** holds.                             |
| Parked            | in `parked` (see below) | Kept, never planned or built, until Thomas moves it back. Its open parts are parked too.               |

## Order

The backlog view keeps the epic order in its database document `backlog/roadmap` as `{now, next, later, parked}` (issue numbers, in order).

- **Now**: built first. **Next**: planned or being planned; its parts queue after those of Now. **Later**: kept in view, planned only when moved up or when nothing else is ready.
- Depth epics go in **Now**, ordered as [maturity.md](maturity.md#order) sets out.
- Thomas moves epics in the view. Apart from depth epics, Claude never reorders epics on its own: it adds an epic from Thomas's idea or a product pass pick at the end of `next`, and one that the quality review or Claude found itself at the end of `later` (Thomas decides whether it moves up). It puts an epic where Thomas picked on its plan card and removes closed ones. When Thomas parks an epic, the dispatcher adds its open parts to `parked` in `backlog/rank`, and takes them out when he moves it back. An epic number in `startNow` starts its epic thread at the next check. Open epics missing from the document count as Later. Re-read the document right before each write, write with its version, and change only the ids being moved.
- Epic order places issues: when an epic's parts are filed, they go in `backlog/rank` right after the last open part of the epics ranked above it (Now before Next before Later), or at the end if there are none. When Thomas moves an epic, the next dispatch moves its parts the same way, leaving `pinned` issues where they are. A part added later (a review finding, a missing piece) is placed the same way, except that a `bug` keeps the review rule and goes near the top. Inside and across epics, Claude orders the issues for engineering reasons under the Rank rules.

## From an idea to shipped work

1. **Intake.** An idea comes from Thomas (the view's idea box, `backlog/inbox`, or a message), a product pass, or the vision. One that fits in one pull request and is clear becomes a `feature` issue as before. Anything bigger or still vague becomes an epic labelled `investigating`, at the end of `next`. When in doubt, make it an epic: planning is cheap, and building the wrong thing is not.
2. **Plan.** The dispatcher gives an investigating epic in Now or Next the next free slot, ahead of the issue queue, so the question reaches Thomas early. While 3 or more epics are `proposed`, a new plan waits until no issue is ready. Later epics are planned only once moved up, or when no issue is ready to build. The epic thread reads the code and docs, researches how others do it and what the tools allow, and writes the plan and the parts (each with a size) into the epic. Then it asks Thomas once, on one decision card: Build it now, Build it next, Change it, or Park it.
3. **Approve.** On his answer the same thread files the parts as `feature` issues, ticks them into the epic's checklist, removes `proposed`, places the epic and its parts as above, and tells the factory thread, whose dispatch refreshes the view. For a change, it rewrites the plan and asks again. For park, it moves the epic to `parked`.
4. **Build and test.** The dispatcher hands out the parts like any other issue. Each feature thread builds, tests, reviews and merges its part, then ticks it in the epic. The thread that merges the last part checks the epic's **Done when** in the app and closes the epic, or files the missing part.

## Snapshot

Refreshed by the retrospective on 2026-12-12. The backlog view is live.

### Now

- Eleven depth epics, one per feature area, with 41 of 60 listed parts done: #816 tasks (6/9), #821 pages (4/9), #827 mail (8/9), #832 Home and Today (3/4), #836 calendar (3/5), #840 assistant (3/5), #844 agent runs (3/4), #848 search (3/4), #852 browser (4/4), #856 projects (2/5), #859 settings (2/2). Scores are in [maturity.md](maturity.md).
- #896 **Make projects a workspace for agents**: 2 of 16 parts done.

### Next

- Approved, parts filed: #882 **Turn pages into databases** (9/14), #898 **See everything waiting on me** (0/12), #900 **Automate agents with schedules, wakes and events** (0/13), #963 **Personal and work Copilot side by side** (0/6), #991 **Keep runs going when a plan hits its limit** (0/4).
- Proposed, waiting on Thomas: #897 runs as threads, #899 agents under a project lead, #901 branch to merge inside Ariadne, #902 backlog and roadmap in Ariadne, #903 agents testing the app, #904 agent safety and limits, #905 the Ariadne project inside Ariadne, #1003 dictation, #1128 GitLab.
- #676 **Keep agents and the factory working in the cloud** and #673 **Run the software factory inside Ariadne**.

### Later

- #1002 **Talk with the AI in a natural voice conversation**. Investigating.

### Parked

- #650 **Reach the workspace from the phone and other computers** (parked 2026-12-11).

### Done

- #647, #648, #649, #651 **Stay fast with large projects**, #652 **Make Ariadne the browser to live in**, #883 **Look and feel like Linear**, #941 **AI usage, cost and limits** and #1012 **Keep Ariadne running in the tray** are closed.
