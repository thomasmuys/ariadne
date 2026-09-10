# Capability Map

**Status:** Comprehensive candidate landscape
**Rule:** Presence here means "must be considered," not "must be built."

## System shape

```mermaid
flowchart TB
    CC["Command Center"]
    Registry["Project Registry and personal context index"]
    Projects["Projects and Workstreams"]
    Inbox["Inbox and connected sources"]
    Knowledge["Knowledge and memory"]
    People["People and relationships"]
    Time["Calendar, goals, and routines"]
    Agents["Agents and automations"]
    Policy["Permissions, approvals, and audit"]

    CC --> Registry
    Registry --> Projects
    Registry --> Inbox
    Registry --> Knowledge
    Registry --> People
    Registry --> Time
    Agents --> Policy
    Policy --> Projects
    Policy --> Inbox
    Policy --> Knowledge
    Policy --> Time
```

Diagram intentionally exposes unresolved architecture: Project Registry is accepted for cross-project awareness, while a broader personal context index is only a candidate. They may become one system, layered systems, or separate indexes.

## Capability domains

### 1. Command Center and attention

Purpose: answer "what deserves attention, what changed, and where should I continue?"

Accepted primitives:

- **Command Center:** global operating view across Projects.
- **Focus Queue:** compact ranked attention list with minimal inline actions.
- **Navigation Sidebar:** persistent navigation shell with customizable Project access.

Proposed default modules:

- **Global Ask/Search:** cited cross-project query and routing.
- **Focus Queue:** top attention items, usually 5–10.
- **Project Pulse:** concise health/continuity signal per Project.
- **Recent Activity:** short, meaningful change feed.

Important boundary: Command Center is not a full task manager, analytics warehouse, or wall of widgets. Inline Focus Queue actions should remain narrow—currently `Open` and `Snooze`; deeper actions belong in details or overflow.

Candidate attention signals:

- blocked or due Open Loops;
- stale Workstreams;
- waiting items needing follow-up;
- decisions without owners or deadlines;
- Candidate Memory needing review;
- Agent Runs awaiting approval or review;
- changed artifacts;
- Projects without a credible next action;
- newly ingested items with high urgency or uncertain routing.

Open design problem: ranking must be legible. If user cannot explain why an item appears, Focus Queue becomes another noisy inbox.

### 2. Projects and Project Operations

Purpose: keep intent, context, decisions, work, AI activity, artifacts, and next actions coherent over a Project's life.

Accepted:

- Project Intake and Project Blueprint;
- Quick Create, Guided Intake, Import Existing, and Clone From Playbook as candidate intake modes;
- Project, Workstream, Thread;
- Open Loop, Work View, Task Graph;
- Playbook and Playbook Studio;
- Project Brain and Context Pack;
- Agent and Agent Run;
- `.ariadne/` Project Control Folder.

Candidate project lifecycle:

`Idea -> Blueprint -> Active -> Paused -> Completed | Abandoned -> Archived -> Restored`

Lifecycle needs semantics beyond labels:

- whether agents and automation may run;
- whether inbox items can attach;
- how memory ages;
- whether indexing remains active;
- what completion freezes or summarizes;
- what archive removes from attention views;
- how restoration rebuilds context.

### 3. Work representation

**Open Loop** is the common unresolved-work concept. Candidate types:

- Task
- Question
- Decision Needed
- Risk
- Blocker
- Waiting
- Follow-up
- Promise / Commitment
- Idea

**Work Views** render shared data differently:

- Kanban;
- list or checklist;
- timeline;
- dependency map;
- question board;
- phase or production flow;
- blocked, waiting, stale, due, or needs-decision lenses.

Example defaults:

| Project | Suggested flow |
| --- | --- |
| Software | Backlog, Ready, Doing, Review, Done |
| Research | Open Questions, Investigating, Evidence Found, Answered |
| DIY | Plan, Buy Materials, Build, Test, Finish |
| Board game | Design, Prototype, Playtest, Revise, Manufacture |

Task Graph should remain a model, not mandatory UI. It connects blocking, dependency, and informative relationships while allowing simple views.

### 4. Universal inbox and capture

**Status:** Candidate extension from broader personal-system vision.

Purpose: normalize incoming attention without forcing user to visit every source.

Potential inputs:

- email;
- RSS/Atom;
- calendar changes;
- GitHub and source-control events;
- saved pages and bookmarks;
- files and watched folders;
- quick capture, voice notes, and clipboard actions;
- agent observations;
- application notifications.

Candidate workflow:

`Receive -> Deduplicate -> Normalize -> Enrich -> Route -> Review -> Act -> Archive`

AI may summarize, classify, extract entities, identify likely Project/Person/Topic, suggest Open Loops, and draft responses. Deterministic code should fetch, parse, deduplicate, apply known rules, maintain cursors, and execute approved actions.

Open boundary: universal inbox may either be a first-class global domain or only a routing surface into Projects. This follows directly from product-center decision.

### 5. Knowledge, memory, and provenance

Purpose: retain useful understanding without treating every transcript as truth.

Accepted project layer:

- Project Brain;
- Observed, Candidate, and Pinned Memory;
- Context Packs.

Candidate broader layer:

- documents, notes, journals, bookmarks, and sources;
- full-text and semantic search;
- entity and relationship extraction;
- decision records;
- source citations and excerpts;
- temporal validity and contradiction tracking;
- confidence and human confirmation;
- rich document blocks, canvas, and visual planning;
- personal knowledge shared across Projects.

Open question: whether personal knowledge is copied into Project Brains, referenced from them, or queried through a layered context builder.

### 6. Decisions and artifacts

**Status:** Candidate primitives repeatedly suggested but not yet designed.

**Decision Ledger** could record:

- question and decision;
- status and effective date;
- rationale and rejected alternatives;
- supporting sources;
- owner and affected scope;
- reversibility;
- superseding decision.

**Artifact Registry** could record:

- artifact identity and kind;
- authoritative location;
- producing human, Thread, or Agent Run;
- related Project, Workstream, Decision, and Open Loops;
- version or checksum;
- review state;
- whether artifact is current, replaced, or archived.

These should not duplicate Git, filesystems, or document stores. Ariadne should index identity, meaning, provenance, and state.

### 7. People and relationships

**Status:** Candidate broader-system domain.

Potential capabilities:

- contacts and organizations;
- identity resolution across email, calendar, and source systems;
- relationship to Projects, Workstreams, commitments, and decisions;
- meeting and communication history;
- follow-up reminders;
- private notes and consent-aware memory;
- personal CRM views.

Risk: people data is unusually sensitive. Inferences about relationships or sentiment require strict provenance, visibility, correction, and retention controls.

### 8. Calendar, goals, and routines

**Status:** Candidate broader-system domain.

Potential capabilities:

- events, reminders, deadlines, and availability;
- Project milestones and review checkpoints;
- goals and Areas of Responsibility;
- habits, recurring routines, and periodic reviews;
- daily and weekly planning;
- time-aware agent suggestions;
- scheduling through approval-aware tools.

Open model question: a Goal can span Projects; an Area of Responsibility may never complete. Forcing both into Project distorts their semantics.

### 9. Agents and Agent Runs

Accepted distinction:

- Agent is reusable role/capability configuration.
- Agent Run is one auditable execution.

Each Agent should eventually declare:

- purpose and instructions;
- provider/runtime requirements;
- permitted tools and data scopes;
- Context Pack rules;
- input and output contract;
- approval policy;
- budget, time, and retry constraints;
- memory write policy;
- expected evaluation signals.

Each Agent Run should retain:

- provider/runtime and model when available;
- initiating user, automation, or Agent;
- Context Pack and tool grants;
- events, tool calls, approvals, outputs, and errors;
- files and records touched;
- timestamps, status, usage signals, and termination reason;
- review and durable outcomes.

Agent Runs should be useful even when raw model reasoning is unavailable. Audit depends on inputs, actions, sources, decisions exposed by the runtime, and results—not hidden chain-of-thought.

### 10. Permissions, approvals, and policy

**Status:** Parked for deep design.

Candidate Capability Grant levels:

- Read
- Suggest
- Draft
- Apply
- Execute
- Publish

Likely scoping dimensions:

- Project and Workstream;
- tool and action;
- path or record type;
- time window;
- one Run versus standing policy;
- user presence;
- reversibility and impact.

Suggested safe default remains Read + Suggest. Detailed model is parked because a simplistic linear permission ladder will not capture action risk.

### 11. Automation

Purpose: perform reliable recurring work without asking an LLM to rediscover deterministic steps.

Candidate types:

- schedules;
- source events and webhooks;
- rules and filters;
- Project lifecycle events;
- user commands;
- Agent-proposed plans converted into governed workflows.

Every automation should expose trigger, conditions, steps, data access, side effects, retries, idempotency, approval points, history, and disable controls.

### 12. Search and Global Chat

Accepted boundary: Global Chat queries and routes over Project Registry. It is not silent cross-project execution authority.

Capabilities:

- locate Project, Workstream, Thread, artifact, Decision, or memory by topic;
- cite why a result matched;
- compare related work across Projects;
- summarize Project state and change;
- find stale or unresolved work;
- recommend where new information belongs;
- hand off into a Project, Workstream, or intake flow before mutation.

Search should combine:

- structured filters;
- exact/full-text search;
- relationship traversal;
- semantic retrieval;
- recency and trust signals;
- permission filtering;
- source citations.

### 13. Local desktop capabilities

**Status:** Working hypothesis for optional Avalonia companion.

High-value native capabilities:

- global quick-capture shortcut;
- system tray and notifications;
- filesystem watchers and local indexing;
- offline queue and SQLite cache;
- microphone and voice capture;
- clipboard actions;
- local model gateway;
- supervising Codex, Claude, and Copilot runtimes;
- operating when browser is closed.

Companion should begin narrow. Rebuilding full web UI twice is not justified without proven desktop-specific value.

## Candidate cross-domain substrate

Earlier research proposed a generic `Item` and `Relationship` graph. Strong version keeps common integration metadata while preserving typed domain records.

Candidate shared envelope:

```text
SourceRecord
├── source system and external ID
├── content kind
├── title and searchable text
├── occurred, received, and indexed times
├── processing state
├── provenance and raw reference
├── security scope
└── typed domain reference
```

Candidate relationship:

```text
Relationship
├── subject reference
├── relationship type
├── object reference
├── source
├── confidence
├── temporal validity
└── confirmation state
```

Examples:

- Email concerns Project.
- Task originated from Email.
- Article mentions Technology.
- Meeting involved Person.
- Decision supersedes Decision.
- Note supports Goal.

Do not reduce all records to one schemaless table. Shared envelopes and relationships should support typed domains, not replace them.

## High-value journeys

### Resume a dormant Project

1. Open Project from Command Center.
2. See purpose, current state, Project Pulse, recent decisions, changed artifacts, and top Open Loops.
3. Generate a sourced "since you were last here" Context Pack.
4. Continue existing Workstream or create a new one.
5. Agent receives scoped context and declared permissions.

### Turn an email into governed action

1. Connector receives and deduplicates message.
2. System resolves sender and likely Project.
3. Agent summarizes and suggests task, reply, and reminder.
4. User approves or edits proposals.
5. Deterministic services create Open Loop, save draft, and schedule reminder.
6. Provenance links every outcome to source message and approval.

### Ask a cross-project question

1. User asks where a topic was discussed.
2. Project Registry searches structured, full-text, relationship, and semantic indexes.
3. Result cites matching Projects, Workstreams, Threads, Decisions, and artifacts.
4. User selects destination.
5. Any mutation continues inside selected Project context.

### Create a Project through conversation

1. Guided Intake explores purpose, success, constraints, connected sources, and suggested Playbooks.
2. System produces Project Blueprint.
3. User reviews folder, initial Workstreams, Open Loops, Project Brain seed, and privacy/storage mode.
4. Approval creates Project and Project Control Folder.

### Produce a daily brief

1. Deterministic jobs collect deltas and filter noise.
2. Ariadne groups changes by Project, person, source, urgency, and unresolved implication.
3. Agent summarizes only reduced high-value set.
4. Brief cites sources and separates fact, inference, and recommendation.
5. User routes selected items into action.

## Capability progression

Sequence from source conversation remains useful as a dependency model, not a roadmap commitment:

1. **Continuity foundation:** Projects, Workstreams, Open Loops, decisions, notes, Command Center, search, quick capture.
2. **Universal intake:** email, RSS, calendar, GitHub, saved content, deduplication, routing.
3. **AI triage:** summaries, urgency, entities, Project links, action extraction, briefs.
4. **Knowledge and memory:** documents, citations, semantic retrieval, graph, Decision Ledger, memory review.
5. **Tool-using assistant:** governed creation, updates, drafts, scheduling, reports, and research.
6. **Proactive support:** risk detection, follow-up, stale-work recovery, and habit-aware suggestions.

Each layer should remain useful when later layers or premium agents are unavailable.
