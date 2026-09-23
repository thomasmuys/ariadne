# Durable note preview

Issue [#279](https://github.com/thomasmuys/ariadne/issues/279) adds the first
desktop create, edit, save and reopen path. It is a bounded increment toward
the personal-use gate [#82](https://github.com/thomasmuys/ariadne/issues/82).

The renderer presents notes through the narrow `DesktopBridge` methods in
`src/contracts/note.ts`. The sandboxed preload validates responses and exposes
no path, SQL or general IPC. The desktop main process accepts calls only from
its owner frame. The worker composes a trusted `local:owner` actor and dispatches
through the public application service, which calls the content module's note
operation; adapters do not write tables. The service checks authorization before
reads and again inside the owning write transaction.

The command is either `create` with expected revision 0 or `save` with an item
ID and positive expected revision. Both carry a retry key, title and editor
format 1 document. The operation rejects extra fields, item references and
unsupported document nodes. Accepted state remains payload version 2 in
`content_items`; schema 5 adds heads, immutable revisions, change sets,
receipts and a sequenced outbox. The current row and all five companion records
commit atomically. A stale save returns the current and requested base
snapshots. A same-key retry returns the original receipt without another event.

The workspace lists supported notes and visible placeholders for retained
unsupported rows. The editor keeps a local draft and its accepted base while
navigating within the process. Failed and stale saves leave the draft intact.
Opening a newer revision is an explicit action; a local copy can be restored
with its original base, so saving it still conflicts if accepted work advanced.
The editor re-reads on focus to discover missed events after reconnect. Undo
continues to operate on the editor session, separately from durable revisions.

The v5 migration seeds a baseline revision only for supported v4 notes and
preserves unknown raw records. The retained `version-4.sql` fixture exercises
upgrade and failure recovery. This preview owns no project membership, accepted
item references, managed resource objects, proposals, HTTP/MCP endpoint or
history restore UI. Those capabilities require their owning modules and
separate migrations; no data is removed when they arrive.
