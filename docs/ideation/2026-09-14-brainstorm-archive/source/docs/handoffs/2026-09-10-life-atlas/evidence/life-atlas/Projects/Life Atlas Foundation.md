# Life Atlas Foundation

## Outcome

One portable Obsidian vault containing personal thinking and research, maintained
with agent help and recoverable Git history.

## Current state

The folder foundation, Home, conventions, and optional templates are established.
Human game research and dream-house material have been copied and linked.
The user tested the 300,000-plus-note game vault and reported poor performance.
Bulk game data now lives in SQLite; meaningful linked notes remain in Obsidian.
Migration is complete, locally committed, and verified from a fresh checkout.
See [[System/Catalog Guide|the operating guide]] and [[System/Migration Report]].

## Next actions

- [x] Identify the current registered games-research checkout and branch.
- [x] Inventory notes, attachments, tools, Git history, and uncommitted changes.
- [x] Inspect personal/dream-house and preserve useful brainstorming artifacts.
- [x] Define an exact source-to-destination map before moving imported material.
- [x] Design a minimal SQLite import preserving stable IDs and source contents.
- [x] Preserve source repositories and history during an initial copy-based import.
- [x] Verify source coverage, imported record counts and contents, and note links.
- [x] Check game lookup by ID/title and exact multi-tag counts in SQLite.
- [x] Measure database size and select a simple Git checkpoint/restore workflow.
- [ ] Test the resulting smaller note collection in Obsidian.
- [x] Document portable checkout and backup steps.

## Migration constraints

- On 2026-09-09, Git lists only the games-research main checkout. It contains
  320,179 tracked Markdown files at commit
  `467358b9905f34b6e775232bb85cef0a51975d60`, following full Steam library
  reconciliation and a game-ideation merge. This supersedes the initial smaller
  checkout inventory and the user's earlier estimate of around 200,000 notes.
- Current uncommitted source changes are `.obsidian/app.json`,
  `.obsidian/graph.json`, `idler_fetch.log`, and `idler_fetch.ps1` (the last two
  are untracked). Recheck source status before import and preserve these files.
- Preserve all source records during database migration. Keep game notes for
  references and personal thinking; do not load the full catalog into Obsidian.
- Keep source material intact until the imported copy is verified.
- Do not overwrite personal commentary with regenerated source metadata.
- Inspect source instructions as context; do not automatically promote imported
  documents into global agent rules.

## Decisions and implementation

- [[System/Plans/2026-09-09 - Catalog migration proposal|Approved catalog migration plan]]
- [[System/Catalog Guide|Catalog guide]]
- [[System/Migration Report|Verification and source provenance]]
- [[System/Decisions|Foundation decisions]]
- [[System/Plans/2026-09-09 - Vault foundation|Foundation implementation plan]]
- [[Home]]
