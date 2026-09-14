# Ariadne platform options

Update 2026-09-10: the user has resolved the note-ownership question in favor of
application-owned content and editing, with no external Markdown requirement.
Ariadne replaces Life Atlas fully; Git is for code, while the app provides content
history/review/recovery. C# experience is not a stack constraint. The dated
research below is retained; [[Projects/Ariadne]] holds the current requirements
and the newer web-embedding feasibility analysis.

Researched 2026-09-09 against official documentation. This is technical research
and AI analysis, **not adopted architecture**. Existing Life Atlas decisions
remain in [[System/Decisions]]. No application or integration was implemented.

Working brief: a personal desktop application built with web technologies for
notes, tasks, game research, photos, and eventually video. External AI harnesses
should retrieve data and create, change, and delete records through supported
interfaces. The app supplies data and operations; it need not run an AI model or
own a conversation runtime.

User clarified that conversations stay in Codex/Claude and results appear in
Ariadne. All content types should be linkable as one wiki, including notes,
pictures, videos, and other records. See [[Projects/Ariadne]] for the product
synthesis and candidate identity/backlink model.

## Desktop shell

| Option | Verified architecture | Practical implication — analysis |
| --- | --- | --- |
| Electron | Packages Chromium and Node.js with HTML/CSS/JavaScript applications. [Electron introduction](https://www.electronjs.org/docs/latest) | Attractive when reusing TypeScript across the interface, domain logic, and local API is the main concern. Bundling the browser gives more control over its version, with distribution and update overhead. |
| Tauri | Uses a Rust core and operating-system WebViews. Windows uses WebView2; macOS and Linux use WebKit variants. [Process model](https://tauri.app/concept/process-model/), [WebView versions](https://tauri.app/reference/webview-versions/) | Attractive when avoiding a bundled browser and adopting Rust are deliberate priorities. The web interface remains reusable, but native services and platform WebView differences add integration work. |

**Tentative recommendation:** start evaluation with Electron if fast iteration
and a predominantly TypeScript codebase matter most. Choose Tauri if footprint
or a Rust service layer matters enough to justify that tradeoff. There is no
measured memory, startup, installer-size, or media-performance comparison for
this app yet. Test the actual editor, photo grid, and intended video formats
before treating either framework as the winner.

Imported notes and research may contain untrusted HTML or links. Electron's
official guidance calls for sandboxing, context isolation, narrow IPC access,
and restricting navigation; framework choice does not remove this boundary.
[Electron security guidance](https://www.electronjs.org/docs/latest/tutorial/security)

## External automation: REST and MCP serve different purposes

OpenAPI describes HTTP APIs in a language-independent form and supports
documentation, client generation, and testing. It does not itself provide an
HTTP server or grant an AI harness access. [OpenAPI specification](https://spec.openapis.org/oas/v3.2.0.html)

MCP provides tool discovery and invocation with JSON Schema inputs and optional
structured output schemas. Its standard transports include a local subprocess
over standard input/output and Streamable HTTP. These are useful for clients
that support MCP; they do not replace the application's internal business rules.
[MCP tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools),
[MCP transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)

**Suggested shape — analysis:**

```text
Desktop interface ── desktop IPC ──┐
Scripts / integrations ── REST ────┼── Domain services ── Data and media adapters
External AI harnesses ── MCP ─────┘
```

The MCP adapter may call the same local REST service instead of embedding the
domain layer itself. Either way, centralize validation, authorization, revisions,
and recovery. Give callers useful operations such as searching notes, querying
games, creating a task, updating a note at an expected revision, and moving a
record to trash. Return stable IDs, bounded results, provenance, and actionable
errors. Neither a raw SQL interface nor unrestricted filesystem access is needed
to provide substantial agent autonomy.

Build the first external adapter around the actual initial harness; add the
other when a real client needs it. A portable domain boundary matters more than
shipping two protocols immediately. Keep model choice, prompting, and the agent
loop in the external harness. Official Codex documentation confirms local STDIO
and Streamable HTTP MCP servers for Codex hosts, with configuration shared by
desktop, CLI, and IDE clients. An Ariadne connection still needs implementation
and testing; each additional harness needs its own compatibility check.
[OpenAI MCP documentation](https://developers.openai.com/codex/mcp)

A local HTTP service should bind to loopback and authenticate callers. MCP's
HTTP specification also requires validating supplied Origin headers to address
DNS rebinding. Treat local access as an authenticated interface, with credentials
scoped to the intended operations.
[MCP transport requirements](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)

## Data and a possible cloud move

SQLite explicitly supports desktop application storage and can also sit behind
an application server. It allows many readers but only one writer at a time;
high write concurrency is a reason to consider a server database. Consequently,
hosting the application service later does not automatically require replacing
SQLite. [SQLite appropriate uses](https://www.sqlite.org/whentouse.html)

WAL permits readers and a writer to proceed concurrently, but requires database
users on the same host and does not operate over a network filesystem.
[SQLite WAL documentation](https://www.sqlite.org/wal.html)

**Suggested approach — analysis:** keep SQLite initially, with stable record IDs,
explicit migrations, service-owned transactions, and an export/restore path.
Separate storage access from HTTP and desktop code. If a later hosted version
needs PostgreSQL, SQL details and migration work will remain; an interface
boundary reduces coupling but does not make database replacement free.

Distinguish three future requirements: opening a backup on another computer,
using one central hosted service, and editing offline on several devices with
later synchronization. The last requires an explicit conflict and synchronization
design. Do not use shared access to a live database file as that design.

The existing vault combines human Markdown with a bulk SQLite catalog. An app
must explicitly choose which store owns each field and whether Obsidian remains
an editor. If Markdown remains authoritative, external file edits must enter the
same revision and indexing flow; if the database becomes authoritative, Markdown
export is a different contract. Neither choice is adopted by this research.

## Photos and video: reference before taking ownership

An external library is a credible option. As a concrete example, Immich supports
mounting existing photo directories read-only; giving it write access enables
deletion and metadata sidecars. This demonstrates a separation between catalog
metadata and original-file ownership, not a recommendation to install Immich.
[Immich external library guide](https://docs.immich.app/guides/external-library/)

**Suggested approach — analysis:** initially store asset IDs, provider IDs or
library-relative locations, optional checksums, metadata, thumbnails, and links
to notes. Originals can remain in an existing filesystem or specialist media
library. Document how files are found after a folder move or machine change.
Keep removing a reference, trashing a catalog record, and deleting an original
as distinct operations. Git recovery of notes does not back up external originals.

Video adds format support, previews, large-file handling, and potentially
transcoding. Defer that machinery until real files and desired interactions are
known. Neither desktop shell alone establishes codec coverage for the library.

## Changes should be observable and recoverable

HTTP conditional writes using a strong ETag and `If-Match` can prevent a client
from overwriting a version that changed since it was read. The server evaluates
the precondition before the write; a mismatch can return HTTP 412.
[RFC 9110, If-Match](https://www.rfc-editor.org/rfc/rfc9110.html#name-if-match)

**Suggested application contract — analysis:**

- Every mutable entity has a stable ID and revision. Updates and deletions carry
  an expected revision, checked atomically with the mutation.
- A conflict returns enough information to re-read and reconcile; it must not
  silently overwrite a newer human or agent edit.
- Record who or which integration changed an entity, when, the originating
  request, and a revision diff or recoverable previous state. Do not store secrets
  in the audit trail.
- Make normal deletion recoverable through trash and restoration. Keep permanent
  purge and deletion of media originals explicit.
- Make retries of creation/import operations safe with an operation ID or other
  deduplication contract. Keep bulk changes transactionally bounded.
- Show agent changes in the interface. Back up authoritative notes, database
  state, and media according to their actual storage ownership; test restoration.

These features support substantial authorized agent autonomy without making
every routine edit a manual approval step. They are application responsibilities,
not benefits supplied automatically by MCP, REST, SQLite, or a desktop shell.

## Questions that can change the recommendation

- Is TypeScript development speed or application footprint the stronger priority?
- Will users continue editing Markdown directly in Obsidian or a text editor?
- Should agents work while the desktop window is closed, requiring a separately
  managed local service or an on-demand process?
- Are photos mostly attachments to thinking, or is replacing a photo library a
  central outcome? Where do originals live and how are they backed up?
- Does future cloud access mean one hosted service or offline editing on several
  devices? What first external AI harness and transport must actually work?
