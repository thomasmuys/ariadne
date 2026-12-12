# Feature maturity

Ariadne grew wide fast: most areas got a first version in a handful of issues and then the factory moved on. Thomas, 2026-12-11: "none of them feel finished ... each feature needs to be really looked at and see how it can become better." So depth is now the default. Every feature area has a score against the best tool for that job and a standing **depth epic** that lists what is missing. The factory keeps building those gaps until the area is finished, and the backlog is refilled from them so it never runs dry.

## Areas

The inventory below is a snapshot: the live score, gap list and parts are in each depth epic. The retrospective refreshes this table, and the quality review rescores one area each day.

| Area                       | Reference                                  | Score | Depth epic | Scored     |
| -------------------------- | ------------------------------------------ | ----- | ---------- | ---------- |
| Tasks                      | Linear (with Jira and ClickUp)             | 3     | #816       | 2026-12-11 |
| Pages and the editor       | Notion and Obsidian                        | 3     | #821       | 2026-12-11 |
| Mail                       | Superhuman and Outlook                     | 2     | #827       | 2026-12-11 |
| Home, Today and capture    | Things 3, Sunsama and Todoist              | 3     | #832       | 2026-12-11 |
| Calendar                   | Notion Calendar, Outlook and Fantastical   | 2     | #836       | 2026-12-11 |
| Assistant                  | Claude desktop and ChatGPT desktop         | 3     | #840       | 2026-12-11 |
| Agent runs                 | Cursor, Claude Code, Codex app and T3 Code | 3     | #844       | 2026-12-11 |
| Search and commands        | Raycast, Linear's command menu, Notion     | 3     | #848       | 2026-12-11 |
| Browser                    | Arc and Chrome                             | 3     | #852       | 2026-12-11 |
| Projects                   | Linear projects and Basecamp               | 2     | #856       | 2026-12-11 |
| Settings and first start   | Linear, Raycast and VS Code settings       | 3     | #859       | 2026-12-11 |
| Backups, trash and history | Time Machine, Notion's page history        | 4     | none yet   | 2026-12-11 |

A new area (a new view or a feature big enough to have its own guide page) gets a row and a depth epic when it ships.

**Look and interaction: Linear, in every area** (Thomas, 2026-12-11). Each area's reference above sets what it should do; Linear is the reference for how all of them look and feel: layered, calm chrome, rows edge to edge, icon and word on properties, quick quiet motion and every action a keystroke away. An area scores 4 only when it also meets that bar, as the **Polished** line of the Definition of finished and [design.md](design.md) set out.

## Scores

| Score | Name          | Means                                                                                                                               |
| ----- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Sketch        | The core action works on the happy path.                                                                                            |
| 2     | Usable        | It can be used daily, but actions a user of the reference tool takes every week are missing.                                        |
| 3     | Solid         | The weekly actions are there; power features, edge cases or polish are missing.                                                     |
| 4     | Finished      | Meets the **Definition of finished** in [AGENTS.md](../AGENTS.md), and a user of the reference tool misses nothing they use weekly. |
| 5     | Best in class | Better than the reference for Thomas, because it is one workspace with AI and agents in every part.                                 |

Score from the app, not the code: use the area as a user of the reference tool would for a week's worth of work, with the reference's current feature list beside you (search the web for it; never rely on memory, these tools change monthly). The goal is 4 everywhere, then 5 where it matters most to Thomas.

## Depth epics

A depth epic is a GitHub issue labelled `epic` and `depth`, from Thomas's standing approval on 2026-12-11. It never needs `investigating`, `proposed` or a plan card: its parts are filed and built like any approved epic. It holds:

- **Goal**, **Reference** and **Score** (with the date and one line on why).
- **Has today**: what the area already does, so nobody files it twice.
- **Gaps**, under Capabilities, Polish, Edge cases and robustness, and AI and agents: everything a user of the reference tool would miss, whether or not it is filed yet.
- **Open questions**: only real product direction for Thomas (what the app should become), asked on a decision card and answered in the epic.
- **Parts**: the gaps filed as `feature` issues, a few at a time (see the limits below).

A depth epic closes when its area reaches 4. If Thomas wants it at 5, a new one opens.

A gap that changes what the app is (a new object model, writing to an outside service for the first time, a new kind of account) is not filed straight away: it goes under **Open questions** and onto Thomas's next card. Everything else a reference tool has and Ariadne lacks is engineering's call: file it.

## Parts: build the whole thing

The lesson of the first months is that big ideas were cut into the thinnest slices that could ship. A part of a depth epic is still one pull request, but it delivers a whole capability, not a first pass:

- Its **Done when** lists the edge cases, keyboard, empty and error states, undo, agent access and guide update that make it finished, not only the happy path.
- Size it honestly: a capability that needs two pull requests is an `L` that its thread splits, not an `M` with half the work left out.
- A feature thread builds to the **Definition of finished**, not to the narrowest reading of the issue. What it can't fit goes back into the epic's gap list, never silently dropped.

## Where the work comes from

An issue is **ready** when it is an open `feature` issue that is not parked, not `in progress` or `blocked`, and whose `Follows` prerequisites are all closed: the same test the dispatcher uses to start one. The numbers below are Claude's choice and the retrospective tunes them.

1. **Backlog top-up** (every dispatch). When fewer than 15 issues are ready, the dispatcher files the next gaps as parts until 25 are ready or the gap lists hold only open questions. It takes the lowest-scored area first, then goes round the areas, and appends the new parts to the end of `order` in that round-robin order, so parallel slots land on different files. It never waits for a card to do this.
2. **Quality review** (daily, [quality-review.md](quality-review.md)). Its findings in an area go into that area's depth epic, as a part or a gap. It also rescores one area per run (the one scored longest ago; table order breaks ties): it walks the area against the reference, updates the epic's score and gap list, and files at most 3 of its top gaps as parts.
3. **Product pass** (at most once a day, on a day the top-up had to run). It takes the lowest-scored area, researches the reference tool's current features on the web, walks the area in the real app as that tool's user would, writes the gaps into the epic and files at most 5 as parts. It also compares the app with [the vision](vision.md) and the roadmap for whole directions no epic covers. Only open questions and new directions go to Thomas, on one card.
4. **Feature threads**. A thread that sees a gap next to its work (a missing key, an edge case, a sibling action) adds it to the epic's gap list instead of building it or forgetting it.

An area without a depth epic (one that scored 4) keeps its score in the table above. When a rescore puts it below 4, the quality review opens its depth epic.

## Order

This is the one place for how depth work is ordered; AGENTS.md and roadmap.md point here.

- Depth epics sit in **Now** of `backlog/roadmap`, in the order Claude ranks the areas (lowest score and most daily use first). Thomas can move them like any epic. Claude adds only depth epics to Now, so every other epic in Now is one Thomas put there.
- While any area is below 4, depth parts rank ahead of the parts of new-capability epics, except the parts of an epic Thomas put in Now, `pinned` issues and anything in `startNow`.
- New depth parts go at the end of `order` (round-robin across areas, as the top-up does), bugs keep the review rule, and Claude may move depth parts up for engineering reasons like any other issue.

The retrospective tracks the scores: they should only go up.
