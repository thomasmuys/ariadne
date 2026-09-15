# Editor proof evidence

Issue #8 / catalogue 191. Candidate implementation and decision:
[EDITOR.md](../architecture/EDITOR.md).

## Automated scope

`tests/editor-proof.test.ts` runs through the existing `npm run test:coverage`:

- Real ProseMirror selection, formatting, undo/redo and table row edits.
- Rich HTML paste via `EditorView.pasteHTML`, preserving supported formatting and
  tables while discarding active links, scripts and images.
- A generated 1,000-paragraph note, editing at its end and schema roundtrip with
  Japanese text, accents and emoji. This is Unicode document coverage, not IME.
- Dirty incoming revisions leave the live editor document, selection and undo
  intact; older/duplicate/invalid numbers cannot replace pending state.
- Explicit opening is refused during composition; displaced drafts remain
  recoverable, including across successive external updates.
- Undo back to baseline is clean. React StrictMode route changes retain the same
  editor DOM; opening the incoming baseline creates a fresh empty undo session.

## Runtime evidence

Observed on Windows on 15 September 2026 with Node 24.19.0 and npm 12.0.2:

- `npm ci --ignore-scripts --no-audit --no-fund` installed the locked graph.
- Full strict type checks, production renderer/desktop/preload build, formatting,
  lint and import boundaries passed. After the browser-found baseline fix, build
  and lint passed again (`build-schema-final.log`).
- Final focused editor/renderer run: 22/22 passed (`focused-final.log`).
  `npm run verify:gates`: 65/65 passed (`gates.log`). Published plan validation
  passed (`plan.log`).
- The first local `npm run quality` stopped at coverage: 227/228 tests passed,
  with the real renderer build hitting its unchanged 15-second subprocess limit.
  Coverage with two outer workers again passed 227/228; both builds completed but
  the same test exceeded its unchanged 20-second whole-test limit. The existing
  renderer-toolchain test then passed alone, 3/3, in 19.31 seconds overall.
  These failures remain failures in `quality-first.log` and
  `coverage-constrained.log`; `toolchain-isolated.log` records the isolated result.
  No test timeout, fixture, quality policy or coverage threshold was changed.
  Full hosted CI remains required for the final reviewed candidate.

External command logs are in `%TEMP%/ariadne-issue-8-editor-foundation`, outside
application Git history. Screenshots and accessibility observations are retained
in the implementation task's browser tool transcript.

The built renderer was exercised in the actual in-app Chromium browser through
loopback preview, using only synthetic data:

- Text selection plus Ctrl+B, Ctrl+Z and Ctrl+Shift+Z changed formatting and
  correctly returned to **Unchanged sample** when undone. Browser QA exposed and
  repaired a schema-identity dirty-comparison defect; the React regression now
  covers it through real DOM editing and keyboard undo under StrictMode.
- HTML clipboard paste retained bold/emphasis and a two-column table. Add row
  worked. A dirty draft plus a pending incoming revision survived a round trip to
  Workspace, with invoking-link focus restored.
- Opening the newer sample focused the new editor, cleared Undo/Redo and retained
  a visible local copy. Reopening that copy recovered its formatting and both
  tables. Undo returned to the incoming baseline and clean status.
- The 1,000-paragraph fixture opened, Ctrl+End reached its end, and typing
  `Final observation: café 日本語 😀.` was visible there. Undo removed that edit.
  Automation action round trips were 181 ms for opening and 480 ms for entering
  that string; these include automation overhead and are **not** per-keystroke
  latency measurements or a performance guarantee.
- At a 320-by-760 viewport, controls wrapped, the editor scrolled within a
  494-pixel-high area and document client/scroll widths both measured 305 pixels
  (the remaining width was the vertical scrollbar). No horizontal page overflow
  was observed. No browser error logs were reported. Temporary viewport settings,
  tabs and the owned preview process were cleaned up after the exercise.

## Limits and follow-through

The independent review found that Electron silently vetoed normal closing when
the renderer protected a draft or retained copy. The repair adds a native
**Keep editing / Discard session** prompt. Keep editing is both the default and
cancel response; only explicit discard overrides that pending unload.
`tests/desktop-unload.test.ts` exercises the actual window factory with a mocked
Electron boundary, covering default/cancel/unexpected responses and explicit
discard without a persistent bypass. Together with the existing renderer draft
and retained-copy guards, the focused run passed 10/10. Strict type checks,
scoped lint and the desktop/preload rebuild passed.

A bounded native attempt used the repaired build and Electron 44.3.0 with a
disposable profile. The application window appeared, but native UI inspection
stalled before any editor interaction and was interrupted. The owned process
tree was then closed. **Actual native close/cancel/discard remains unverified**;
neither forced cleanup nor the mocked test is evidence of that interaction.
`native-unload/report.json`, `native-unload/setup-attempts.log`,
`unload-focused-first.log` and `unload-build-desktop.log` preserve this repair's
evidence and limits in the external evidence directory above.

Composition events are deliberately described as simulated. No installed Windows
IME candidate-window session is attested by the portable tests. Production editor
delivery must manually exercise at least a real CJK IME (candidate selection,
commit/cancel, reconversion, navigation and an incoming update during composition).
No persistence, durable acceptance/restore, agent transport, resource import,
installer, native database, crash or relaunch recovery behavior is claimed here.
The supported schema and session proof do not establish arbitrary-document
performance, schema migration compatibility or screen-reader speech quality.
