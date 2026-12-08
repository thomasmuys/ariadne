# Catalog Migration

Migration approved and completed on 2026-09-09. Import, consolidation, snapshot,
and fresh-checkout verification are complete. Changes are integrated locally.
Operational instructions: [[System/Catalog Guide]].

## Source and preservation

Authoritative source: games-research main, commit
`467358b9905f34b6e775232bb85cef0a51975d60`. Git registered only this checkout at
inspection. Its original repository and history remain at
`E:\Projects\games-research`; personal artifacts remain at
`E:\Projects\personal\dream-house`. These are provenance locations, not runtime
dependencies. The imported catalog and copied artifacts travel with Life Atlas.

Source uncommitted changes were preserved: `.obsidian/app.json`,
`.obsidian/graph.json`, `idler_fetch.log`, and `idler_fetch.ps1`. Temporary personal
server state and tokens remain at the source and were not imported as knowledge.
No source repository was retired, moved, or rewritten.

## Independent source audit

- 184,518 game/store entries, 135,634 organizations, four catalog index documents.
- 320,156 original documents; 248,304,551 bytes in the fixed Git archive.
- 173,572 game entries have tags; 10,946 have none.
- AND-tag results: Automation + Incremental = 1,286; Action + Strategy = 10,646;
  Idler + Incremental = 3,515.

Original archive-document manifest SHA-256:
`1eaaf5c31decde6a6d605c8c61cd4bc71ae9ea25e10d75894ffa2fa8446f0164`.
The manifest hashes each sorted path, a NUL, its original-content SHA-256, and LF.
Archive bytes are the comparison basis; Git line-ending conversion means these
need not equal raw Git blob sizes.

Five records disagree between declared ID and filename/store URL: store IDs
201270, 2995920, 900883, 901735, and 901776. The filename ID is used only because
the original store URL corroborates it. Original declarations remain in metadata
and raw documents, with explicit import warnings. They are separate store entries,
not silently merged with the games sharing their declared IDs.

Legacy `key:[]` formatting and one U+0099 control character are repaired only in
the parsing buffer. Original source bytes stay intact. Literal titles such as
`NULL` remain valid text. No source content is executed as agent instructions.

## Human material

Copied 22 Markdown notes, 35 game-project attachments, and 12 dream-house HTML
explorations. Added a dream-house entry note and two game references: Frostpunk
and Papers, Please. Source-to-destination paths and content hashes are recorded
in `System/Data/consolidation-manifest.json`.

Geometry and ideation material retain working thoughts and links. Historical
implementation documents live under System/Archive/Game Research. Dream-house
artifacts represent past explorations, not newly adopted user decisions.

## Database verification and storage

Two full imports matched the independent source counts, all 320,156 raw-document
hashes, and the three independent AND-tag counts. Integrity and foreign-key checks
passed, with zero rejected documents. The repeat import took 358 seconds.

The database contains 430 tags, 2,738,658 game-tag relations, and 390,440 game-role
organization relations. One repeated source relationship for Dangerous FightCIA
(2684310) is represented once in the normalized relation; the original duplicate
remains in raw source and metadata. All 390,441 original relationship entries are
accounted for. Unique case-insensitive matching resolves 4,959 of them across
1,764 distinct path corrections. No organization targets remain unresolved.

Lossless compaction with 16 KiB SQLite pages reduced the database from
1,319,383,040 to 722,223,104 bytes. All original hashes, counts, and integrity
checks passed again afterward. Future imports use the same compact layout.

The tracked snapshot is `System/Data/games.snapshot.sqlite`. Its SHA-256 is
`c528ed7fc221c15b3161a2c96ef659b29dccdd7feb90ea23fe85d163544ebf03`.
Creating its validated checkpoint took 122.72 seconds on this computer.

An isolated local Git experiment packed the snapshot into 160,536,130 bytes.
A one-record title change increased packed history by 18,379 bytes, to
160,554,509 bytes. The first pack took 77 seconds; the second took 86 seconds.
This supports ordinary Git for the present local workflow; these timings and
delta savings are measurements of that example, not promises for large updates.

Git's default large-file threshold skips delta compression for files above
512 MiB. Setup therefore sets `core.bigFileThreshold=1g` and `pack.threads=1`
locally for this repository. Reassess storage when snapshots approach 1 GiB or
before selecting a remote host. [Git configuration documentation](https://git-scm.com/docs/git-config/2.51.1.html)

Original repositories remain untouched. This migration does not create an
off-device backup. Machine-readable manifests and measurements are in System/Data.

## Final checks

All 69 copied files matched their manifest hashes; 206 heading links and all file
links resolved. Markdown uses LF consistently across checkouts; attachment bytes,
including the original HTML, are exempt from Git newline conversion.

The vault currently contains 53 Markdown notes. Automated checks are separate
from the user's Obsidian performance trial, which remains to be performed.
An independent Windows clone ran `./atlas.ps1 setup`, installed its pinned
dependency, restored the committed snapshot, and reproduced ID/title lookups and
all three AND-tag counts. A Unicode reference note could be created and refreshed.
All 69 copied-file hashes matched in that checkout, and local Git settings were
verified. The 48-test suite passed; final and scoped code reviews have no open
findings. Older-checkpoint recovery is covered by isolated test fixtures.

The complete repository packed to about 219 MB, including attachments and
existing history. No remote was configured or used. The source commit, worktree
status, and hashes of its four uncommitted files remained unchanged at completion.
