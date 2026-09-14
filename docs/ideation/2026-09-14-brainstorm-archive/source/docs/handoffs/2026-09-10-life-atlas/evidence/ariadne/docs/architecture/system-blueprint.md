# System Blueprint

**Status:** Working architecture hypothesis

**Decision state:** Not accepted; validate against Huly-based alternative
**Target shape:** Local-first, single-user modular monolith with optional native companion and replaceable local agent runtimes

## Recommendation in one sentence

Use C#/.NET as Ariadne's reliable domain and integration core, a TypeScript web application as its richest universal UI, and an optional Avalonia companion for capabilities that truly require native OS access.

## Architecture drivers

Ariadne is expected to become:

- domain-heavy across Projects, memory, inbox, people, time, knowledge, permissions, and audit;
- integration-heavy across email, feeds, files, calendars, Git, and agent runtimes;
- background-work-heavy through synchronization, indexing, document processing, automation, and AI jobs;
- trust-sensitive because AI can propose or execute actions against private data;
- local-first while retaining a credible cloud-hosting path;
- long-lived and likely to outlast individual model providers and agent SDKs;
- rich in browser interactions such as editors, canvas, graph, timeline, email composition, and dashboards;
- potentially native on desktop for files, tray, quick capture, voice, and local runtime supervision.

These drivers favor strong domain contracts and replaceable edges over one-language purity.

## Proposed logical architecture

```mermaid
flowchart TB
    Web["TypeScript web client"]
    Desktop["Optional Avalonia companion"]
    Host["ASP.NET Core host"]
    Modules["Domain modules"]
    Jobs["Workers and scheduler"]
    Policy["Permissions, approvals, audit"]
    AgentHost["Local Agent Host"]
    Providers["Codex, Claude, Copilot, local models"]
    Data["PostgreSQL, object store, search/vector indexes"]
    Control["Portable .ariadne control folders"]
    Sources["Email, RSS, calendar, Git, files, webhooks"]

    Web --> Host
    Desktop --> Host
    Host --> Modules
    Jobs --> Modules
    Modules --> Policy
    Modules --> Data
    Modules --> Control
    Sources --> Jobs
    Modules --> AgentHost
    AgentHost --> Providers
    AgentHost --> Policy
```

## Runtime and framework

### .NET 10 and ASP.NET Core

.NET 10 is current LTS through November 2028. C# is well suited to typed commands, asynchronous integration work, background services, serialization, dependency injection, authorization, and testable domain models.

ASP.NET Core provides host, API, authentication, SignalR, static-file serving, health checks, and worker integration without requiring a distributed architecture.

Primary source: [.NET releases and support](https://learn.microsoft.com/en-us/dotnet/core/releases-and-support).

### ABP versus plain ASP.NET Core

ABP is current framework favorite, not a decision.

Potential value:

- explicit module dependencies;
- authentication and authorization;
- audit logging;
- event bus;
- background jobs and workers;
- object storage abstractions;
- automatic REST APIs;
- Entity Framework integration;
- module extension points and multiple UI options.

Potential cost:

- layered/DDD ceremony before product shape stabilizes;
- conventions that obscure ordinary ASP.NET Core behavior;
- unnecessary multi-tenancy and enterprise concepts;
- many projects and abstractions for small modules;
- false confidence that plugin loading solves database and versioning isolation.

Selection rule: implement one real vertical slice twice—ABP and plain ASP.NET Core with the same boundaries. Keep ABP only if it removes meaningful Ariadne work without making change paths harder to understand.

Primary sources: [ABP documentation](https://abp.io/docs/latest/), [ABP modularity](https://abp.io/docs/latest/framework/architecture/modularity/basics), [ABP module customization](https://abp.io/docs/latest/customizing-application-modules-guide).

## Modular-monolith structure

Avoid microservices until deployment independence, fault isolation, or scale proves necessary.

Candidate repository:

```text
/src
  Ariadne.Host/
    ASP.NET Core API, auth, SignalR, static web hosting

  Ariadne.Worker/
    sync, indexing, scheduled automations, document and AI jobs

  Ariadne.AppHost/
    Aspire development orchestration

  Ariadne.BuildingBlocks/
    IDs, time, results, events, security, provenance, observability

  Modules/
    Projects/
    Work/
    Decisions/
    Artifacts/
    Inbox/
    Mail/
    Feeds/
    Calendar/
    People/
    Knowledge/
    Search/
    Agents/
    Approvals/
    Automations/
    Notifications/

/web
  TypeScript browser client

/desktop
  Optional Avalonia companion

/agent-hosts
  Optional TypeScript or Python provider adapters
```

Do not create every folder on day one. Structure shows intended ownership.

### Boundary rules

- Modules own their domain invariants and writes.
- No module reaches directly into another module's tables.
- Cross-module reads use contracts, projections, or explicitly shared references.
- Cross-module effects use application commands or events with idempotent handlers.
- Agent adapters never receive `DbContext` or unrestricted repositories.
- UI never becomes canonical authority for permission or validation.
- Integration raw payloads remain traceable without leaking into domain models.
- Shared building blocks stay small; business concepts belong to owning modules.

### Internal shape

Use the least ceremony that preserves boundaries. Large modules may contain Domain, Application, Infrastructure, API, and Contracts. Small modules may use vertical features:

```text
Projects/
  CreateProject/
  UpdateProject/
  ImportProject/
  GetProjectOverview/
  BuildContextPack/
  Events/
```

## Web UI options

### Recommended: TypeScript browser client

Use React, Svelte, or another TypeScript-first web stack after a focused UI spike. Exact framework remains open.

Why it currently leads:

- browser ecosystem dominates block editors, canvas, graphs, timelines, drag/drop, email composition, and collaboration;
- BlockSuite is a TypeScript/web-component candidate;
- independent frontend can evolve without pushing presentation concerns into backend modules;
- OpenAPI-generated types and runtime schemas can keep contracts aligned;
- production assets can still be served by ASP.NET Core as one deployable application.

Costs:

- two primary languages;
- duplicated runtime validation if contracts are poorly generated;
- separate frontend testing and build system;
- risk of frontend inventing parallel domain logic.

### Strong alternative: Blazor Web App

Blazor supports static server, interactive server, interactive WebAssembly, and automatic render modes. It can keep most UI in C# and use JavaScript interop for specialized components.

Choose Blazor when:

- UI is primarily forms, lists, dashboards, and workflow;
- one developer values unified C# tooling more than direct JS-library access;
- rich editor/canvas needs can be contained behind a few web components;
- shared validation and DTO tooling produces real leverage.

Reject Blazor if central product surfaces require continuous low-level integration with a large TypeScript editor/canvas ecosystem.

Primary source: [Blazor render modes](https://learn.microsoft.com/en-us/aspnet/core/blazor/components/render-modes?view=aspnetcore-10.0).

### Avalonia browser target

Avalonia can target WebAssembly, but its browser rendering model uses Skia through CanvasKit/WebGL rather than being a conventional DOM-first application. Do not choose it as primary web UI without prototypes covering startup, accessibility, text editing, clipboard, drag/drop, mobile browsers, automation, and JS editor integration.

Current position: browser target is technically interesting but not default architecture.

Primary sources: [Avalonia WebAssembly platform guide](https://docs.avaloniaui.net/docs/platform-specific-guides/webassembly), [Avalonia supported platforms](https://docs.avaloniaui.net/docs/supported-platforms).

### Avalonia desktop companion

Desktop companion should initially own only native advantages:

- global quick capture;
- tray and notifications;
- local file watchers and indexing;
- microphone and voice capture;
- clipboard commands;
- offline queue and local cache;
- local-model gateway;
- lifecycle supervision for Codex, Claude, and Copilot runtimes.

It can open full web views for complex workflows. Expand native UI only when evidence shows value.

## Data architecture

### Hybrid project storage

Accepted ADR combines:

- portable, human-readable `.ariadne/` Project Control Folder for durable project metadata;
- application database and indexes for fast queries, relationships, embeddings, operational history, and cross-project views;
- heavy or derived data outside Project folder;
- a logical storage model usable by future cloud adapter.

See [`../adr/0002-hybrid-project-storage.md`](../adr/0002-hybrid-project-storage.md).

Important unresolved detail: "source of truth" must be per data category, not one global slogan.

Candidate authority split:

| Data | Likely authority |
| --- | --- |
| Project identity, goals, accepted decisions, playbook binding | Project Control Folder with app projection |
| User accounts, secrets, connector cursors | Application store / secure credential store |
| Agent event stream, approvals, automation runs | Application store, exportable summaries |
| Full-text/vector indexes | Derived and rebuildable |
| Large files | Original location or object store plus indexed metadata |
| External email/calendar/Git records | External system remains origin; Ariadne stores references, projections, and local operational state |
| Personal cross-project knowledge | Open; cannot naturally live in one Project folder |

### PostgreSQL

Working default:

- transactional canonical application data;
- JSON only for bounded external metadata, not as replacement for schema;
- built-in full-text search initially;
- vector extension for local embeddings if semantic search proves useful;
- outbox/inbox records for reliable module events;
- row/version concurrency for sync and long-running work.

### Object storage

Use filesystem locally and S3-compatible abstraction when hosted. Store content hashes, provenance, encryption metadata, and authoritative source reference. Avoid copying every external file without retention policy.

### Search

Start layered:

1. structured database queries;
2. exact and full-text search;
3. relationship traversal;
4. semantic retrieval using local embeddings;
5. optional specialized search engine only after measured need.

Search results must preserve permission scope and citations. Vector similarity alone must not determine trust.

## Integration architecture

Each connector needs:

- official auth flow and secure credential ownership;
- incremental cursor/checkpoint;
- idempotent ingestion;
- raw-source reference and normalized envelope;
- retry, backoff, rate-limit, and dead-letter behavior;
- deduplication and deletion semantics;
- explicit write capabilities separate from read sync;
- health and last-success visibility;
- deterministic test fixtures.

Suggested pipeline:

`Fetch -> Validate -> Persist source record -> Deduplicate -> Normalize -> Project typed domain record -> Index -> Enrich -> Route`

AI enrichment must be replayable and replaceable. Ingestion cannot depend on agent availability.

## AI and agent boundary

Application owns:

- `IAgentRuntime` contract;
- tool definitions;
- permissions and approval policy;
- Agent and Agent Run records;
- context assembly;
- durable state and outputs;
- audit and observability;
- provider routing and graceful degradation.

Provider runtimes own:

- vendor authentication;
- model interaction and provider-specific session behavior;
- emitted runtime events;
- optional provider-native tools within explicitly granted sandbox.

Application tools should be narrow and typed:

```csharp
public interface IAriadneTools
{
    Task<SearchResults> SearchKnowledgeAsync(
        SearchKnowledge request,
        CancellationToken cancellationToken);

    Task<OpenLoop> CreateOpenLoopAsync(
        CreateOpenLoop request,
        CancellationToken cancellationToken);

    Task<EmailDraft> PrepareEmailReplyAsync(
        PrepareEmailReply request,
        CancellationToken cancellationToken);

    Task<ApprovalRequest> RequestApprovalAsync(
        CreateApproval request,
        CancellationToken cancellationToken);
}
```

Every state-changing tool needs runtime validation, authorization, idempotency, optional approval, audit, and predictable result.

Detailed provider strategy: [`subscription-agent-runtimes.md`](subscription-agent-runtimes.md).

### Supporting .NET AI libraries

These remain candidates behind Ariadne-owned contracts:

- [`Microsoft.Extensions.AI`](https://learn.microsoft.com/en-us/dotnet/ai/microsoft-extensions-ai) for common chat/embedding abstractions, local models, telemetry, caching, and test doubles when a model-level client is useful.
- [Microsoft Agent Framework](https://learn.microsoft.com/en-us/agent-framework/overview/agent-framework-overview) for provider-neutral orchestration or Copilot integration experiments, but never as owner of Ariadne domain, approval, or durable Run state.
- [Official Model Context Protocol C# SDK](https://github.com/modelcontextprotocol/csharp-sdk) for ASP.NET Core-hosted tool servers and compatible clients.
- Official OpenAI and Anthropic C# API clients only when user intentionally enables metered API usage; they are not primary subscription path.
- Python worker only for specialist OCR, ML, local inference, or document processing that lacks a practical .NET path.

Do not install all of these by default. Each enters architecture only for a demonstrated workload.

## API and protocol boundaries

- OpenAPI for web/desktop application contracts.
- SignalR for live sync progress, Agent Run events, notifications, and approval updates.
- MCP for exposing permissioned Ariadne tools to compatible local runtimes.
- JSON-RPC or provider SDK for controlling local agent processes.
- Internal application commands/events for domain coordination.

MCP is a tool boundary, not canonical domain API and not the complete agent runtime.

## Deployment shapes

### Local single-machine

ASP.NET Core host, PostgreSQL or supported local configuration, browser UI, optional Avalonia companion, and local agent runtimes all run on user's machine. Strongest subscription and filesystem fit; more local setup.

### Home server plus local bridge

Server hosts data and web UI. Small trusted companion on workstation owns subscription runtimes, local files, quick capture, and device integrations. Communication must use explicit device identity, encryption, and revocable grants.

### Hosted private instance

Cloud host runs application and storage. Subscription runtimes may still need local bridge because consumer logins and local tools belong to user device. Do not copy credential files to server.

### Future managed cloud

Not first constraint. Requires sync/authority, tenant isolation, billing, data residency, account linking, abuse controls, and provider terms review.

## Development orchestration

.NET Aspire can coordinate host, worker, frontend, PostgreSQL, object storage, and sidecars during development. It can orchestrate polyglot workloads; it does not replace application modularity or production deployment design.

Primary source: [Add Aspire to an existing app](https://learn.microsoft.com/en-us/dotnet/aspire/get-started/add-aspire-existing-app).

## Quality attributes

### Recoverability

- app should expose backup and restore;
- derived indexes are rebuildable;
- Project Control Folder has versioned schema and migration path;
- agent/tool side effects have visible status and compensation guidance;
- interrupted jobs resume from checkpoints.

### Inspectability

- every inference links to source and confidence;
- every action links to initiator, permission, approval, and result;
- Context Pack contents remain inspectable;
- sync and automation health are user-visible.

### Degraded operation

- Projects, search, and deterministic workflows work without premium agents;
- queued AI tasks show provider/limit state;
- local models can cover embeddings and simple classification;
- agent failure never corrupts canonical domain state.

### Security and privacy

- secrets stay in official credential stores or application secret store;
- least-privilege tool grants;
- untrusted content is clearly separated from instructions;
- external content does not gain tool authority through prompt text;
- sensitive data scopes are explicit;
- logs avoid leaking email, documents, tokens, or model context.

### Evolvability

- provider adapters are replaceable;
- module boundaries reflect domain ownership;
- API contracts are versioned;
- editor technology remains a component, not the database model;
- local and hosted modes share logical semantics.

## Decisions deliberately deferred

- ABP versus plain ASP.NET Core.
- React versus Svelte versus Blazor.
- BlockSuite versus another editor.
- exact sync/CRDT strategy.
- single PostgreSQL instance versus alternate local store.
- plugin marketplace or dynamic third-party modules.
- dedicated search engine.
- public multi-user deployment.
- detailed Capability Grant model.

Each should be resolved by product need and evidence, not stack fashion.
