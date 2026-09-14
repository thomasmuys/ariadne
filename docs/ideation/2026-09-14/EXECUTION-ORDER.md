# Ariadne — First execution order

93 work items: 89 original First entries, 3 added prerequisites, and quality bootstrap B01. Catalogue IDs and GitHub issue numbers are separate identifiers.

GitHub tracker: [#1](https://github.com/thomasmuys/ariadne/issues/1)

## Scope and sequencing decisions

- Quality bootstrap B01 / GitHub #94 is execution position 0 and blocks both previous roots. It includes its own minimal tooling; existing catalogue IDs and positions 1-92 are unchanged. GitHub enforcement availability is separate from completing runnable checks.
- Preserve all 233 catalogue IDs and their original First/Next/Explore classification. First has 89 original items, Next 102, Explore 42; there are no unclassified items.
- Add A01 safe upgrades, A02 CI, and A03 representative fixtures as First prerequisites. These complement existing testing/backup items rather than replacing them.
- Create one issue for each original First item. Stack issues are enablers; connection/delivery issues are integration or usability gates. Closing an enabler does not close a downstream feature automatically.
- Catalogue 218 mentions boards but 83/84 are Next. First proves shared state using project and all-task lists; board layouts and advanced global task views remain Next.
- Catalogue 217 uses minimal source records and linked ordinary notes for findings/decisions. Rich source capture, evidence management, and specialized research UI remain Next 65/66.
- Catalogue 1 initially restores the supported single-page workspace; richer tabs, tab groups, and split panes remain Next 4/5.
- Use explicit link picking for First 19/216. Automatic name recognition, alias suggestions, and semantic search remain Next/Explore.
- First 171 requires bounded rendering and measured responsiveness. Next 207 names an optional virtualization library, not a mandatory prerequisite for paginated lists.
- Minimal safe handling of trashed targets and schema upgrades is necessary now; richer repair UX (40) and upgrade UX (175) remain Next.
- The ordered queue is a safe single-person execution order. Only listed blockers are hard dependencies; unrelated lanes may proceed independently. Integration gates do not block their own component work.
- First personal-use checkpoint 227 precedes the agent lane. External credentials/API exposure are implemented only with scoped authorization, review-first, safe retries, and stale-write protection already present.
- No full migration, cloud sync, embedded chat, embedded web apps, advanced media interfaces, or automatic application of agent changes is added to First.

## 0. Establish quality and coverage gates before all other work

| Order | Catalogue ID | Work item | Hard prerequisites |
| --- | --- | --- | --- |
| 0 | B01 | Establish quality and coverage gates before feature work · [#94](https://github.com/thomasmuys/ariadne/issues/94) | Ready to start |

## 1. Decide the visual baseline and prove the desktop toolchain

| Order | Catalogue ID | Work item | Hard prerequisites |
| --- | --- | --- | --- |
| 1 | 226 | Choose a visual mix · [#2](https://github.com/thomasmuys/ariadne/issues/2) | [#94](https://github.com/thomasmuys/ariadne/issues/94) |
| 2 | 187 | TypeScript · [#3](https://github.com/thomasmuys/ariadne/issues/3) | [#94](https://github.com/thomasmuys/ariadne/issues/94) |
| 3 | 189 | Vite · [#4](https://github.com/thomasmuys/ariadne/issues/4) | [#3](https://github.com/thomasmuys/ariadne/issues/3) |
| 4 | 188 | React · [#5](https://github.com/thomasmuys/ariadne/issues/5) | [#4](https://github.com/thomasmuys/ariadne/issues/4) |
| 5 | 186 | Electron desktop shell · [#6](https://github.com/thomasmuys/ariadne/issues/6) | [#5](https://github.com/thomasmuys/ariadne/issues/5) |
| 6 | 190 | Radix primitives and CSS tokens · [#7](https://github.com/thomasmuys/ariadne/issues/7) | [#6](https://github.com/thomasmuys/ariadne/issues/6), [#2](https://github.com/thomasmuys/ariadne/issues/2) |
| 7 | 191 | Tiptap on ProseMirror · [#8](https://github.com/thomasmuys/ariadne/issues/8) | [#7](https://github.com/thomasmuys/ariadne/issues/7) |
| 8 | 197 | Drizzle plus better-sqlite3 candidate · [#9](https://github.com/thomasmuys/ariadne/issues/9) | [#6](https://github.com/thomasmuys/ariadne/issues/6) |
| 9 | 213 | Electron Forge and locked dependencies · [#10](https://github.com/thomasmuys/ariadne/issues/10) | [#9](https://github.com/thomasmuys/ariadne/issues/9) |
| 10 | 211 | Vitest and database integration tests · [#11](https://github.com/thomasmuys/ariadne/issues/11) | [#9](https://github.com/thomasmuys/ariadne/issues/9) |
| 11 | 212 | Browser and desktop smoke tests · [#12](https://github.com/thomasmuys/ariadne/issues/12) | [#10](https://github.com/thomasmuys/ariadne/issues/10), [#7](https://github.com/thomasmuys/ariadne/issues/7) |
| 12 | A02 | Automated pull-request build and verification pipeline · [#13](https://github.com/thomasmuys/ariadne/issues/13) | [#11](https://github.com/thomasmuys/ariadne/issues/11), [#12](https://github.com/thomasmuys/ariadne/issues/12) |

## 2. Build durable content and shared write rules

| Order | Catalogue ID | Work item | Hard prerequisites |
| --- | --- | --- | --- |
| 13 | 166 | Separate code and personal data · [#14](https://github.com/thomasmuys/ariadne/issues/14) | [#10](https://github.com/thomasmuys/ariadne/issues/10) |
| 14 | 194 | Node service with background workers · [#15](https://github.com/thomasmuys/ariadne/issues/15) | [#14](https://github.com/thomasmuys/ariadne/issues/14) |
| 15 | 195 | SQLite primary storage · [#16](https://github.com/thomasmuys/ariadne/issues/16) | [#15](https://github.com/thomasmuys/ariadne/issues/15) |
| 16 | A01 | Safe schema upgrades and migration recovery · [#17](https://github.com/thomasmuys/ariadne/issues/17) | [#16](https://github.com/thomasmuys/ariadne/issues/16), [#11](https://github.com/thomasmuys/ariadne/issues/11) |
| 17 | 196 | WAL and serialized writes · [#18](https://github.com/thomasmuys/ariadne/issues/18) | [#17](https://github.com/thomasmuys/ariadne/issues/17) |
| 18 | 29 | Stable content identity · [#19](https://github.com/thomasmuys/ariadne/issues/19) | [#18](https://github.com/thomasmuys/ariadne/issues/18) |
| 19 | 31 | Typed content · [#20](https://github.com/thomasmuys/ariadne/issues/20) | [#19](https://github.com/thomasmuys/ariadne/issues/19) |
| 20 | 30 | Content outside projects · [#21](https://github.com/thomasmuys/ariadne/issues/21) | [#20](https://github.com/thomasmuys/ariadne/issues/20) |
| 21 | 198 | Relational relationships first · [#22](https://github.com/thomasmuys/ariadne/issues/22) | [#21](https://github.com/thomasmuys/ariadne/issues/21) |
| 22 | 33 | Shared records across contexts · [#23](https://github.com/thomasmuys/ariadne/issues/23) | [#22](https://github.com/thomasmuys/ariadne/issues/22) |
| 23 | 200 | Separate resource objects · [#24](https://github.com/thomasmuys/ariadne/issues/24) | [#20](https://github.com/thomasmuys/ariadne/issues/20) |
| 24 | 192 | Versioned editor JSON · [#25](https://github.com/thomasmuys/ariadne/issues/25) | [#8](https://github.com/thomasmuys/ariadne/issues/8), [#20](https://github.com/thomasmuys/ariadne/issues/20) |
| 25 | 203 | Zod boundary validation · [#26](https://github.com/thomasmuys/ariadne/issues/26) | [#25](https://github.com/thomasmuys/ariadne/issues/25), [#22](https://github.com/thomasmuys/ariadne/issues/22), [#24](https://github.com/thomasmuys/ariadne/issues/24) |
| 26 | 193 | One application-service layer · [#27](https://github.com/thomasmuys/ariadne/issues/27) | [#26](https://github.com/thomasmuys/ariadne/issues/26) |
| 27 | 202 | Mutable current state plus revisions · [#28](https://github.com/thomasmuys/ariadne/issues/28) | [#27](https://github.com/thomasmuys/ariadne/issues/27) |
| 28 | 138 | Attribution · [#29](https://github.com/thomasmuys/ariadne/issues/29) | [#28](https://github.com/thomasmuys/ariadne/issues/28) |
| 29 | 136 | Revision-checked edits · [#30](https://github.com/thomasmuys/ariadne/issues/30) | [#29](https://github.com/thomasmuys/ariadne/issues/29) |
| 30 | 137 | Grouped change sets · [#31](https://github.com/thomasmuys/ariadne/issues/31) | [#30](https://github.com/thomasmuys/ariadne/issues/30) |
| 31 | 141 | Safe retries · [#32](https://github.com/thomasmuys/ariadne/issues/32) | [#31](https://github.com/thomasmuys/ariadne/issues/31) |
| 32 | 146 | Durable note revisions · [#33](https://github.com/thomasmuys/ariadne/issues/33) | [#32](https://github.com/thomasmuys/ariadne/issues/32) |
| 33 | 147 | History beyond text · [#34](https://github.com/thomasmuys/ariadne/issues/34) | [#33](https://github.com/thomasmuys/ariadne/issues/33) |
| 34 | 150 | Review-first mode · [#35](https://github.com/thomasmuys/ariadne/issues/35) | [#34](https://github.com/thomasmuys/ariadne/issues/34) |
| 35 | 159 | Recoverable trash · [#36](https://github.com/thomasmuys/ariadne/issues/36) | [#35](https://github.com/thomasmuys/ariadne/issues/35) |
| 36 | A03 | Representative sample workspace and scalable test fixtures · [#37](https://github.com/thomasmuys/ariadne/issues/37) | [#36](https://github.com/thomasmuys/ariadne/issues/36) |

## 3. Make a dependable writing workspace

| Order | Catalogue ID | Work item | Hard prerequisites |
| --- | --- | --- | --- |
| 37 | 32 | An openable page for every item · [#38](https://github.com/thomasmuys/ariadne/issues/38) | [#37](https://github.com/thomasmuys/ariadne/issues/37) |
| 38 | 2 | Compact navigation · [#39](https://github.com/thomasmuys/ariadne/issues/39) | [#38](https://github.com/thomasmuys/ariadne/issues/38) |
| 39 | 9 | Readable density controls · [#40](https://github.com/thomasmuys/ariadne/issues/40) | [#39](https://github.com/thomasmuys/ariadne/issues/39) |
| 40 | 11 | Keyboard and accessibility support · [#41](https://github.com/thomasmuys/ariadne/issues/41) | [#40](https://github.com/thomasmuys/ariadne/issues/40) |
| 41 | 13 | Rich notes · [#42](https://github.com/thomasmuys/ariadne/issues/42) | [#38](https://github.com/thomasmuys/ariadne/issues/38) |
| 42 | 14 | Reliable editing · [#43](https://github.com/thomasmuys/ariadne/issues/43) | [#42](https://github.com/thomasmuys/ariadne/issues/42) |
| 43 | 15 | Autosave with visible state · [#44](https://github.com/thomasmuys/ariadne/issues/44) | [#43](https://github.com/thomasmuys/ariadne/issues/43) |
| 44 | 1 | Persistent workspace · [#45](https://github.com/thomasmuys/ariadne/issues/45) | [#44](https://github.com/thomasmuys/ariadne/issues/44), [#39](https://github.com/thomasmuys/ariadne/issues/39) |
| 45 | 6 | Continue where you left off · [#46](https://github.com/thomasmuys/ariadne/issues/46) | [#45](https://github.com/thomasmuys/ariadne/issues/45) |

## 4. Connect knowledge, projects, tasks, and resources

| Order | Catalogue ID | Work item | Hard prerequisites |
| --- | --- | --- | --- |
| 46 | 35 | Simple ordinary links · [#47](https://github.com/thomasmuys/ariadne/issues/47) | [#44](https://github.com/thomasmuys/ariadne/issues/44) |
| 47 | 62 | Preserved catalog provenance · [#48](https://github.com/thomasmuys/ariadne/issues/48) | [#38](https://github.com/thomasmuys/ariadne/issues/38) |
| 48 | 48 | Exact identity lookup · [#49](https://github.com/thomasmuys/ariadne/issues/49) | [#48](https://github.com/thomasmuys/ariadne/issues/48) |
| 49 | 199 | SQLite FTS5 · [#50](https://github.com/thomasmuys/ariadne/issues/50) | [#25](https://github.com/thomasmuys/ariadne/issues/25) |
| 50 | 56 | Bounded results and accurate counts · [#51](https://github.com/thomasmuys/ariadne/issues/51) | [#50](https://github.com/thomasmuys/ariadne/issues/50), [#23](https://github.com/thomasmuys/ariadne/issues/23) |
| 51 | 45 | Global search · [#52](https://github.com/thomasmuys/ariadne/issues/52) | [#51](https://github.com/thomasmuys/ariadne/issues/51), [#38](https://github.com/thomasmuys/ariadne/issues/38) |
| 52 | 46 | Type and project filters · [#53](https://github.com/thomasmuys/ariadne/issues/53) | [#52](https://github.com/thomasmuys/ariadne/issues/52) |
| 53 | 3 | Universal open command · [#54](https://github.com/thomasmuys/ariadne/issues/54) | [#53](https://github.com/thomasmuys/ariadne/issues/53), [#41](https://github.com/thomasmuys/ariadne/issues/41) |
| 54 | 19 | Inline item links · [#55](https://github.com/thomasmuys/ariadne/issues/55) | [#47](https://github.com/thomasmuys/ariadne/issues/47), [#49](https://github.com/thomasmuys/ariadne/issues/49), [#52](https://github.com/thomasmuys/ariadne/issues/52) |
| 55 | 34 | Backlinks · [#56](https://github.com/thomasmuys/ariadne/issues/56) | [#55](https://github.com/thomasmuys/ariadne/issues/55) |
| 56 | 61 | Game detail pages · [#57](https://github.com/thomasmuys/ariadne/issues/57) | [#56](https://github.com/thomasmuys/ariadne/issues/56) |
| 57 | 77 | Project overview · [#58](https://github.com/thomasmuys/ariadne/issues/58) | [#46](https://github.com/thomasmuys/ariadne/issues/46), [#57](https://github.com/thomasmuys/ariadne/issues/57) |
| 58 | 78 | Flexible project sections · [#59](https://github.com/thomasmuys/ariadne/issues/59) | [#58](https://github.com/thomasmuys/ariadne/issues/58) |
| 59 | 79 | Code repository references · [#60](https://github.com/thomasmuys/ariadne/issues/60) | [#58](https://github.com/thomasmuys/ariadne/issues/58) |
| 60 | 80 | Project notes and shared references · [#61](https://github.com/thomasmuys/ariadne/issues/61) | [#59](https://github.com/thomasmuys/ariadne/issues/59) |
| 61 | 81 | Simple tasks · [#62](https://github.com/thomasmuys/ariadne/issues/62) | [#38](https://github.com/thomasmuys/ariadne/issues/38) |
| 62 | 82 | Project task list · [#63](https://github.com/thomasmuys/ariadne/issues/63) | [#62](https://github.com/thomasmuys/ariadne/issues/62), [#58](https://github.com/thomasmuys/ariadne/issues/58) |
| 63 | 94 | Manual collections · [#64](https://github.com/thomasmuys/ariadne/issues/64) | [#61](https://github.com/thomasmuys/ariadne/issues/61) |
| 64 | 96 | Optional tags across types · [#65](https://github.com/thomasmuys/ariadne/issues/65) | [#64](https://github.com/thomasmuys/ariadne/issues/64) |
| 65 | 107 | Media item identity · [#66](https://github.com/thomasmuys/ariadne/issues/66) | [#38](https://github.com/thomasmuys/ariadne/issues/38) |

## 5. Finish review, recovery, and the first usable slice

| Order | Catalogue ID | Work item | Hard prerequisites |
| --- | --- | --- | --- |
| 66 | 206 | Revision-based change notifications · [#67](https://github.com/thomasmuys/ariadne/issues/67) | [#35](https://github.com/thomasmuys/ariadne/issues/35) |
| 67 | 140 | Live updates in open views · [#68](https://github.com/thomasmuys/ariadne/issues/68) | [#67](https://github.com/thomasmuys/ariadne/issues/67), [#63](https://github.com/thomasmuys/ariadne/issues/63) |
| 68 | 149 | Readable diffs · [#69](https://github.com/thomasmuys/ariadne/issues/69) | [#42](https://github.com/thomasmuys/ariadne/issues/42) |
| 69 | 148 | Change-set inbox · [#70](https://github.com/thomasmuys/ariadne/issues/70) | [#69](https://github.com/thomasmuys/ariadne/issues/69), [#68](https://github.com/thomasmuys/ariadne/issues/68) |
| 70 | 156 | Conflict presentation · [#71](https://github.com/thomasmuys/ariadne/issues/71) | [#70](https://github.com/thomasmuys/ariadne/issues/70) |
| 71 | 157 | Restore as a new revision · [#72](https://github.com/thomasmuys/ariadne/issues/72) | [#71](https://github.com/thomasmuys/ariadne/issues/71) |
| 72 | 210 | SQLite backup API plus resource manifest · [#73](https://github.com/thomasmuys/ariadne/issues/73) | [#72](https://github.com/thomasmuys/ariadne/issues/72) |
| 73 | 163 | Manual portable backup · [#74](https://github.com/thomasmuys/ariadne/issues/74) | [#73](https://github.com/thomasmuys/ariadne/issues/73) |
| 74 | 164 | Restore verification · [#75](https://github.com/thomasmuys/ariadne/issues/75) | [#74](https://github.com/thomasmuys/ariadne/issues/74) |
| 75 | 171 | Responsive large collections · [#76](https://github.com/thomasmuys/ariadne/issues/76) | [#68](https://github.com/thomasmuys/ariadne/issues/68), [#66](https://github.com/thomasmuys/ariadne/issues/66) |
| 76 | 174 | Ariadne improvement inbox · [#77](https://github.com/thomasmuys/ariadne/issues/77) | [#63](https://github.com/thomasmuys/ariadne/issues/63) |
| 77 | 216 | Writing → references → knowledge · [#78](https://github.com/thomasmuys/ariadne/issues/78) | [#61](https://github.com/thomasmuys/ariadne/issues/61) |
| 78 | 217 | Source → finding → project decision · [#79](https://github.com/thomasmuys/ariadne/issues/79) | [#78](https://github.com/thomasmuys/ariadne/issues/78) |
| 79 | 218 | Task → project board → global board · [#80](https://github.com/thomasmuys/ariadne/issues/80) | [#68](https://github.com/thomasmuys/ariadne/issues/68) |
| 80 | 222 | Restore → new revision → live views · [#81](https://github.com/thomasmuys/ariadne/issues/81) | [#72](https://github.com/thomasmuys/ariadne/issues/72) |
| 81 | 227 | Build one durable vertical slice · [#82](https://github.com/thomasmuys/ariadne/issues/82) | [#75](https://github.com/thomasmuys/ariadne/issues/75), [#76](https://github.com/thomasmuys/ariadne/issues/76), [#79](https://github.com/thomasmuys/ariadne/issues/79), [#80](https://github.com/thomasmuys/ariadne/issues/80), [#81](https://github.com/thomasmuys/ariadne/issues/81), [#65](https://github.com/thomasmuys/ariadne/issues/65), [#60](https://github.com/thomasmuys/ariadne/issues/60), [#54](https://github.com/thomasmuys/ariadne/issues/54), [#13](https://github.com/thomasmuys/ariadne/issues/13) |

## 6. Connect external agents through the same rules

| Order | Catalogue ID | Work item | Hard prerequisites |
| --- | --- | --- | --- |
| 82 | 142 | Scoped local authentication · [#83](https://github.com/thomasmuys/ariadne/issues/83) | [#35](https://github.com/thomasmuys/ariadne/issues/35) |
| 83 | 204 | Hono HTTP adapter and OpenAPI contract · [#84](https://github.com/thomasmuys/ariadne/issues/84) | [#83](https://github.com/thomasmuys/ariadne/issues/83) |
| 84 | 205 | Official MCP TypeScript SDK · [#85](https://github.com/thomasmuys/ariadne/issues/85) | [#84](https://github.com/thomasmuys/ariadne/issues/84) |
| 85 | 133 | Supported read and write operations · [#86](https://github.com/thomasmuys/ariadne/issues/86) | [#85](https://github.com/thomasmuys/ariadne/issues/85) |
| 86 | 134 | Search and identity resolution · [#87](https://github.com/thomasmuys/ariadne/issues/87) | [#86](https://github.com/thomasmuys/ariadne/issues/86), [#49](https://github.com/thomasmuys/ariadne/issues/49), [#53](https://github.com/thomasmuys/ariadne/issues/53) |
| 87 | 135 | Bounded connected context · [#88](https://github.com/thomasmuys/ariadne/issues/88) | [#87](https://github.com/thomasmuys/ariadne/issues/87), [#56](https://github.com/thomasmuys/ariadne/issues/56) |
| 88 | 220 | Editor and agent → shared operations · [#89](https://github.com/thomasmuys/ariadne/issues/89) | [#88](https://github.com/thomasmuys/ariadne/issues/88), [#82](https://github.com/thomasmuys/ariadne/issues/82) |
| 89 | 221 | Proposal → review → accepted revision · [#90](https://github.com/thomasmuys/ariadne/issues/90) | [#89](https://github.com/thomasmuys/ariadne/issues/89) |
| 90 | 228 | Connect one external harness · [#91](https://github.com/thomasmuys/ariadne/issues/91) | [#90](https://github.com/thomasmuys/ariadne/issues/90) |

## 7. Validate the complete First release in daily use

| Order | Catalogue ID | Work item | Hard prerequisites |
| --- | --- | --- | --- |
| 91 | 229 | Use it for one real game-design effort · [#92](https://github.com/thomasmuys/ariadne/issues/92) | [#91](https://github.com/thomasmuys/ariadne/issues/91), [#77](https://github.com/thomasmuys/ariadne/issues/77) |
| 92 | 225 | Daily use → friction inbox → next increment · [#93](https://github.com/thomasmuys/ariadne/issues/93) | [#92](https://github.com/thomasmuys/ariadne/issues/92) |

## Definition of done

Each issue has specific acceptance checks. Implement through shared application services, update the relevant tests/docs, and attach evidence appropriate to the change. Feature screens must preserve keyboard/focus/error behavior. Never close a workflow gate solely because its component issues are closed.

## Later work

- [102 Next entries](NEXT.md)
- [42 Explore entries](EXPLORE.md)
- [89 original First entries](FIRST.md)

Full Life Atlas migration and retirement remain Next and require separate verified migration evidence.
