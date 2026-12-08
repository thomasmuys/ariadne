# Decision Register

**Purpose:** Separate accepted direction from research recommendations and unresolved ideas.

**Canonical definitions:** [`../../CONTEXT.md`](../../CONTEXT.md)
**Architecture rationale:** [`../adr/`](../adr/)

## Accepted

Treat these as constraints until user revises them.

| ID | Decision | Canonical detail |
| --- | --- | --- |
| PLN-001 | Plan toward a cohesive long-range product, not only a v1 prototype. | [`../product/vision.md`](../product/vision.md) |
| PLN-002 | Disregard `feature/experiment` as product or migration baseline. | [`../product/index.md`](../product/index.md) |
| PRD-001 | Ariadne is an AI project operating system centered on durable Projects. | [`../../CONTEXT.md`](../../CONTEXT.md) |
| PRD-002 | Primary user is Solo Builder; team/company concerns come later. | [`../../CONTEXT.md`](../../CONTEXT.md) |
| PRD-003 | Ariadne's discipline is Project Operations. | [`../../CONTEXT.md`](../../CONTEXT.md) |
| PRD-004 | Project contains durable Workstreams; Workstreams contain Threads. | [`../../CONTEXT.md`](../../CONTEXT.md) |
| PRD-005 | Project Brain is durable curated memory; Context Pack is a scoped briefing. | [`../../CONTEXT.md`](../../CONTEXT.md) |
| PRD-006 | Project Brain distinguishes Observed, Candidate, and Pinned Memory. | [`../../CONTEXT.md`](../../CONTEXT.md) |
| ARC-001 | Ariadne is local-first by default and cloud-capable. | [`../adr/0001-local-first-cloud-capable.md`](../adr/0001-local-first-cloud-capable.md) |
| ARC-002 | Project storage combines portable control data with application databases and indexes. | [`../adr/0002-hybrid-project-storage.md`](../adr/0002-hybrid-project-storage.md) |
| ARC-003 | Git is first supported VCS; Perforce and others remain future extension points. | Detailed repository integration design open |
| PRD-007 | Project Registry enables cross-project awareness; Global Chat queries and routes over it. | [`../../CONTEXT.md`](../../CONTEXT.md) |
| PRD-008 | Project Intake creates a reviewable Project Blueprint before Project creation. | [`../../CONTEXT.md`](../../CONTEXT.md) |
| PRD-009 | User-editable Playbooks replace fixed project-type enum; Playbook Studio creates them. | [`../../CONTEXT.md`](../../CONTEXT.md) |
| PRD-010 | Open Loops represent unresolved work; Work Views present them; Task Graph connects them. | [`../../CONTEXT.md`](../../CONTEXT.md) |
| PRD-011 | Agent is reusable configuration; Agent Run is one auditable execution. | [`../../CONTEXT.md`](../../CONTEXT.md) |
| PRD-012 | Command Center is global operating view across Projects. | [`../../CONTEXT.md`](../../CONTEXT.md) |
| PRD-013 | Focus Queue is compact ranked attention list with minimal inline actions. | [`../../CONTEXT.md`](../../CONTEXT.md) |
| PRD-014 | Navigation Sidebar is persistent app navigation with customizable Project section. | [`../../CONTEXT.md`](../../CONTEXT.md) |

## Working hypotheses

These guide current research but are not approved architecture or product decisions.

| ID | Hypothesis | Why it currently leads | What could overturn it |
| --- | --- | --- | --- |
| HYP-001 | Broader personal context substrate may sit beneath project-centered experience. | Supports email, knowledge, people, time, and cross-project AI without forcing every record into one Project. | Creates two product centers or weakens distinctive Project promise. |
| HYP-002 | Custom .NET modular application is better root than PM fork. | Strong domain, integration, worker, desktop, safety, and long-term control. | Huly spike shows large reuse with low extension/operations cost. |
| HYP-003 | Start as modular monolith, not microservices. | Solo-builder operability and refactoring speed. | Measured isolation/deployment requirement appears. |
| HYP-004 | Evaluate ABP against plain ASP.NET Core. | ABP may provide useful modules, audit, jobs, events, permissions, and API infrastructure. | Ceremony and conventions cost more than infrastructure saved. |
| HYP-005 | TypeScript web client is primary universal UI. | Best direct access to rich browser editor/canvas/graph ecosystem. | Blazor spike integrates required components cleanly with lower overall complexity. |
| HYP-006 | Avalonia is optional native companion, not primary web UI. | Native value exists around files, tray, voice, quick capture, offline, and local runtime supervision. | Full native UX proves essential or browser/Avalonia sharing outperforms DOM UI. |
| HYP-007 | PostgreSQL is default application DB and initial search/vector base. | Mature relational semantics plus full-text and vector options. | Local-first/offline model requires different primary store or sync design. |
| HYP-008 | BlockSuite is component candidate, not application kernel. | Strong TypeScript editor/canvas; avoids inheriting all AFFiNE assumptions. | Integration, persistence, or accessibility spike fails. |
| HYP-009 | AI providers sit behind application-owned `IAgentRuntime` and MCP tools. | Keeps domain, audit, approval, and provider volatility separate. | A provider runtime cannot support required safe integration boundary. |
| HYP-010 | Subscription agents handle high-value reasoning; deterministic code/local models handle volume. | Respects quotas, offline operation, and cost constraint. | Subscription policies or quality make agent use impractical. |

## Proposed product decisions

Need explicit acceptance or revision.

- Command Center defaults to Global Ask/Search, Focus Queue, Project Pulse, and Recent Activity with non-overlapping contracts.
- Project Pulse becomes a product primitive with explicit health, activity, continuity, and confidence semantics.
- Decision Ledger and Artifact Registry become typed Project Operations primitives.
- Universal Inbox becomes either global first-class domain or routing surface; product-center choice decides.
- A typed Source Record envelope normalizes integrations without replacing domain entities.
- Relationship model records source, confidence, temporal validity, and confirmation.
- Project lifecycle uses explicit Active, Paused, Completed, Abandoned, Archived, and Restored semantics.
- Proactive behavior follows staged JARVIS maturity model in [`../product/vision.md`](../product/vision.md).

## Open architecture decisions

- Huly fork/extension versus custom .NET system.
- ABP versus plain ASP.NET Core.
- TypeScript framework versus Blazor.
- BlockSuite versus another editor/content model.
- local persistence, offline write, multi-device sync, and conflict strategy.
- authority split between Project Control Folder and application database per data category.
- Project Registry versus broader personal context index.
- provider adapter process and protocol versioning.
- local bridge security for home-server/hosted use.

See [`open-questions.md`](open-questions.md).

## Parked

- Detailed Capability Grant model covering Read, Suggest, Draft, Apply, Execute, and Publish.
- Team, organization, multi-tenancy, public SaaS, and shared subscription scenarios.
- App/plugin marketplace and untrusted third-party extensions.
- Perforce and non-Git VCS implementation.
- Detailed finance, health, smart-home, and other speculative personal domains.

Parked means important but deliberately deferred. Do not turn these into accidental defaults.

## Rejected or superseded

| Direction | Reason |
| --- | --- |
| `feature/experiment` as baseline | Explicitly disregarded. |
| Chat as organizing root | Projects and Workstreams are durable roots. |
| Fixed project-type enum | User-editable Playbooks fit heterogeneous, evolving Projects. |
| Cloud-only operation | Conflicts with accepted local-first and recoverability goals. |
| Raw chat history as Project Brain | Memory requires curation, trust, and provenance. |
| Global Chat as silent execution authority | Cross-project mutation requires explicit destination/handoff. |
| Task-only work model | Open Loops include questions, risks, waiting, decisions, promises, and blockers. |
| Frappe as preferred foundation | Structurally strong but displaced by TypeScript/.NET preference; remains reference architecture. |
| Plane as preferred root | Strong PM product but too project-centric for broader vision; remains UX reference. |
| Avalonia WebAssembly as default web UI | Technically viable but not preferred without browser behavior/accessibility evidence. |
| Normal model APIs as primary AI path | User explicitly prefers existing subscriptions over pay-as-you-go API billing. |

Huly, ABP, TypeScript frontend, Blazor, and BlockSuite are **not rejected**. They remain candidates or hypotheses.

## Decision procedure

Before promoting hypothesis to accepted:

1. Identify dependent product choice.
2. State alternatives and strongest counterargument.
3. Run evidence-producing spike when uncertainty is technical.
4. Record user acceptance.
5. Update this register.
6. Add ADR only when choice is hard to reverse and rationale matters.
7. Update canonical glossary only if domain language changes.
