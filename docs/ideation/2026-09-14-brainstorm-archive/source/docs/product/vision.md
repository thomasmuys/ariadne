# Product Vision

**Status:** Canonical north star with one unresolved scope decision
**Primary user:** Solo Builder

## North star

Ariadne makes long-lived, AI-assisted work durable, inspectable, and steerable.

A Solo Builder should be able to open Ariadne after minutes, weeks, or years and quickly understand:

- what matters now;
- why it matters;
- what changed;
- which decisions and evidence shaped the current state;
- what remains unresolved;
- what AI has done or proposed;
- where work should continue.

The product succeeds when the user no longer has to reconstruct a project's intent from scattered chats, files, task lists, inboxes, and model outputs.

## Product promise

> Ariadne preserves continuity across human and AI work, then turns that continuity into safe, useful action.

Continuity is more than storage. It means Ariadne can preserve goals, decisions, artifacts, unresolved work, context, provenance, and agent activity in a form that remains understandable and reusable.

## Accepted product center today

Current accepted model is an **AI project operating system** organized around durable **Projects** and **Workstreams**, not chats.

This position differentiates Ariadne from:

- chat clients, where organization follows conversations;
- task trackers, where context and evidence are secondary;
- knowledge bases, where action and operational state are secondary;
- agent shells, where executions may be powerful but continuity belongs to the runtime;
- classic PM suites, whose vocabulary and controls often assume teams, schedules, and corporate reporting.

Canonical language lives in [`../../CONTEXT.md`](../../CONTEXT.md).

## Broader dream

Source conversation also describes a private, all-in-one management system:

- project and work management;
- email and a universal inbox;
- RSS and research digests;
- personal and project knowledge bases;
- contacts and relationship context;
- calendar, reminders, and routines;
- goals, habits, decisions, and commitments;
- files, bookmarks, and captured web content;
- automation and cross-application workflows;
- local models and subscription-backed premium agents;
- an eventual proactive, conversational, possibly voice-enabled "JARVIS."

This is not automatically compatible with a project-rooted product. Personal email, relationships, routines, or knowledge may not belong to any Project. Product design must choose one of three shapes:

1. **Project operating system:** broader domains serve Projects.
2. **Personal operating system:** Projects become one peer domain among several.
3. **Layered system:** a general personal context substrate supports a sharply project-centered primary experience.

Option 3 currently appears promising, but it is a **working hypothesis**, not an accepted resolution. It can still fail by creating two competing centers: a generic graph underneath and a project model above.

## Product principles

### Durable objects over transient conversations

Chats and Agent Runs serve Projects, Workstreams, decisions, artifacts, and commitments. They are evidence and activity, not the root structure.

### Curated memory over indiscriminate capture

Raw activity may be searchable, but important future behavior should be steered by sourced, reviewed, confidence-aware memory. Observed, Candidate, and Pinned Memory make trust visible.

### Context is assembled, not dumped

Project Brain can grow indefinitely. Each Thread or Agent Run receives a scoped Context Pack with recorded sources, making behavior inspectable and reproducible.

### Suggestions become actions through policy

Probabilistic reasoning proposes; deterministic application services validate, authorize, execute, and audit. Sensitive actions require approval or an explicit standing grant.

### Local ownership is a product capability

Projects and durable metadata remain inspectable and recoverable without a mandatory cloud service. Cloud hosting and sync may exist, but cannot become the only viable mode.

### Provider volatility stays at the edge

Models, subscriptions, agent SDKs, and vendor policies will change. Ariadne owns stable domain contracts, action policy, memory, and audit records. Provider runtimes remain adapters.

### Breadth requires a coherent substrate

Adding email, feeds, notes, and calendar as unrelated tabs would create a suite, not an operating system. Shared concepts—source, person, project, time, relationship, provenance, action, and attention—must create real cross-domain value.

### User agency outranks autonomy theater

Proactivity is valuable only when recommendations are relevant, permissions are clear, and actions can be explained. Ariadne should earn greater autonomy through observed reliability.

### Progressive depth

Simple capture, orientation, and continuation should remain easy. Dependency graphs, provenance, memory review, and agent traces should be available without dominating every screen.

## Core user loop

Current candidate loop:

1. **Capture or ingest** an idea, message, source, event, or change.
2. **Orient** it within a Project, Workstream, person, topic, goal, or inbox context.
3. **Understand** intent, history, evidence, relationships, and unresolved implications.
4. **Decide** what matters and which action is appropriate.
5. **Act** personally or through an Agent Run under explicit policy.
6. **Review** result, provenance, and side effects.
7. **Remember** durable outcomes while letting low-value activity age away.

Fresh brainstorming should test whether this loop is truly universal or disguises several unrelated products.

## JARVIS maturity model

"JARVIS" should mean a progression of observable capability:

| Level | Behavior | Trust requirement |
| --- | --- | --- |
| **1. Recall** | Finds sourced information across Projects and connected domains. | Accurate retrieval and citations. |
| **2. Orient** | Summarizes state, changes, risks, and open loops. | Transparent evidence and uncertainty. |
| **3. Recommend** | Suggests priorities, links, plans, and next actions. | Explainable recommendation and easy rejection. |
| **4. Prepare** | Drafts replies, plans, tasks, updates, and artifacts. | Reviewable output; no hidden mutation. |
| **5. Execute with approval** | Invokes tools after explicit confirmation. | Scoped permission, idempotency, audit, and recovery. |
| **6. Execute by policy** | Performs bounded routine work under standing grants. | Proven reliability, monitoring, revocation, and exception handling. |
| **7. Proactive stewardship** | Detects neglected commitments, emerging risk, and useful opportunities. | High relevance, low interruption cost, and strong user control. |

Do not start at Level 7. Proactivity should emerge from trustworthy data, deterministic workflows, and proven lower levels.

## Heterogeneous projects

Ariadne should support software, games, board games, writing, research, DIY, home projects, learning, business ideas, and categories not yet imagined.

Therefore:

- Project cannot equal repository or folder.
- Fixed project-type enums are too restrictive.
- Playbooks should suggest workflows without forcing them.
- Open Loops must cover questions, risks, waiting, decisions, promises, and blockers—not only tasks.
- Work Views should vary by project while sharing underlying operational semantics.

## Boundaries

- Ariadne is not a chat wrapper.
- Ariadne is not a generic dashboard over external apps.
- Ariadne is not a classic enterprise PM suite optimized for staffing and executive reporting.
- Ariadne is not an autonomous agent with unrestricted access.
- Ariadne is not an AI-owned database of inferred truth.
- Ariadne is not cloud-only.
- Ariadne is not committed to replacing every source system; some integrations may remain indexed views plus safe actions.
- Team and company workflows are future expansion, not first-user constraints.
- `feature/experiment` is not a migration baseline.

## Long-range outcomes

A mature Ariadne should let a Solo Builder:

- resume any important effort without a manual context reconstruction session;
- trace claims, decisions, and actions to their sources;
- see attention needs across many Projects without living in a task list;
- ask cross-project questions and receive cited, scoped answers;
- transform inbox noise into reviewed commitments and knowledge;
- delegate bounded work to several AI runtimes without surrendering data authority;
- preserve useful project state outside any single vendor or subscription;
- evolve from reactive assistance toward safe proactive support.

## Product risks

### Scope gravity

Every adjacent domain is useful. Combined without a strong center, they produce an endless personal ERP with weak daily value.

### Generic-model trap

A universal `Item` can simplify ingestion but erase essential semantics. Email, Task, Decision, Memory, and Agent Run have different rules and should not become metadata blobs.

### AI-first fragility

If the product requires a premium agent for basic operation, quotas, expired login, policy changes, or offline use can disable the system.

### Local-first ambiguity

Local-first must eventually define authority, sync, conflicts, recovery, encryption, backup, and multi-device behavior. Files on disk alone do not solve these.

### Inherited-platform tax

Forking a feature-rich product may deliver screens quickly but force Ariadne's model through someone else's assumptions and infrastructure.

### Custom-build tax

Starting from a framework preserves architectural control but sacrifices years of product polish, collaboration behavior, editor work, and integration edge cases.

## Product validation question

The next product session should resolve—or deliberately structure an experiment around—this question:

> Is Ariadne's indispensable value durable project continuity, unified personal context, or safe cross-domain agency?

Architecture should follow that answer, not determine it.
