# Tiptap editor feasibility

Issue [#8](https://github.com/thomasmuys/ariadne/issues/8), catalogue **191**.

## Exercise the sample

Run the existing renderer commands and open **Try the editor sample** from
Workspace (`#/items/editor-proof`). The synthetic session supports formatting,
headings, lists, tables, rich paste, selection and editor undo/redo. The collapsible
sample controls prepare a 1,000-paragraph note or deliver a newer sample revision.
Both appear as pending previews before explicit opening. Samples use no personal
data and nothing is saved to disk.

The editor stays mounted when another sample or Workspace opens. Returning retains
the document, selection and undo stack. Closing/reloading prompts when local edits,
recoverable copies or composition remain; agreeing ends the disposable session.
In Electron, the native **Discard this session?** dialog defaults to **Keep
editing**; Escape and dismissal preserve the session. Only **Discard session**
allows the pending close or reload. Browser preview uses its native unload prompt.
These guards are not crash recovery or the future desktop save protocol.

## ADR: adopt Tiptap for the bounded writing adapter

**Context.** First needs structured local writing with ordinary keyboard editing,
tables and safe incoming-update handling. Durable content, revision operations,
agent access and production format migration have not been implemented here.

**Decision.** Use exact Tiptap **3.31.3** packages (`core`, `react`, `pm`,
`starter-kit`, `extension-table`) with the existing React 19 renderer. The public
npm registry reported these versions and matching peer requirements on
15 September 2026; React 19 satisfies the declared React peer range. Use Tiptap's
ProseMirror bundle rather than separately resolving ProseMirror dependencies.
The local schema includes StarterKit headings at levels 2/3 and TableKit. Disable
links: pasted links keep text without navigation. No image, embedded HTML, upload,
managed-resource or network extension is installed. Schema parsing handles rich
paste; arbitrary HTML is never assigned to the application DOM.

The renderer-only `editor` directory owns this synthetic adapter and its proof
session. It imports no service internals, storage API or shared write operation.
ProseMirror's immutable documents support dirty comparisons without serializing a
long document on every keystroke. `shouldRerenderOnTransaction: false` isolates
React rendering; toolbar selectors subscribe only to formatting/command state.

**Incoming revisions.** A strictly newer synthetic revision becomes pending,
including when the current document is clean. Receipt does not dispatch an editor
transaction, move selection, cancel composition or change local undo. Older,
duplicate and invalid revision numbers are ignored. Opening is explicit and
blocked during composition. A dirty document is first retained as an immutable
local copy, then a new editor mounts with the incoming baseline and empty undo
history. Copies remain visible and can be reopened as undoable local edits.
Further incoming revisions never overwrite earlier retained copies. This is a
feasibility policy for renderer refresh, not authorization to accept a proposal or
write a durable revision. Real acceptance must recheck expected revisions through
the shared application operation and atomically commit content/history metadata.

**Undo versus history.** Tiptap/ProseMirror undo groups local editor transactions.
It is neither durable history nor a restore operation. Opening a newer baseline
starts a new undo session so Undo cannot silently revive old external state.
Undoing edits back to the baseline makes the sample clean. Local copies remain
session-only recovery material even after a clean incoming baseline is opened.

**Alternatives.** Direct ProseMirror supplies the same editing engine but requires
more React integration and extension wiring. A plain textarea does not exercise
structured tables and rich paste. Collaborative CRDT state is unnecessary for
this bounded single-writer/incoming-revision proof.

**Consequences and migration.** Adopt this stack for subsequent writing work,
subject to the evidence limitations below. No database schema, durable document
format, public operation contract or managed resource references change. The
sample JSON is fixture data, not a production serialization promise. The writing
module must define a versioned application document envelope, validate unsupported
nodes and exercise prior-format fixtures before any durable records exist.
Replacing Tiptap later requires a schema/document conversion and new keyboard,
paste, composition and history evidence; it is not a free dependency swap.
Removing this proof removes only synthetic fixtures. Life Atlas remains untouched.

## Evidence and limits

See [editor proof evidence](../quality/EDITOR-EVIDENCE.md). The checked-in tests run
real Tiptap/ProseMirror in jsdom for selection, formatting, table edits, HTML paste,
undo/redo, long-document roundtrip and pending-revision safety. React StrictMode
tests cover navigation retention and synthetic composition interleaving.
Synthetic CompositionEvents and Unicode insertion do **not** attest a real Windows
IME candidate window, language-engine conversion or OS keyboard behavior. These
remain a documented manual compatibility check before production editor delivery.

Primary references: [React integration](https://tiptap.dev/docs/editor/getting-started/install/react),
[TableKit](https://tiptap.dev/docs/editor/extensions/functionality/table-kit),
[undo/redo](https://tiptap.dev/docs/editor/extensions/functionality/undo-redo),
[performance](https://tiptap.dev/docs/guides/performance),
[persistence](https://tiptap.dev/docs/editor/core-concepts/persistence), and the
[official npm registry](https://registry.npmjs.org/@tiptap/react/3.31.3).
