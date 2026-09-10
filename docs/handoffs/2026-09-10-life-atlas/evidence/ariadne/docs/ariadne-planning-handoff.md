# Ariadne Research and Brainstorming Handoff

**Audience:** Fresh product/architecture brainstorming agent

**Mode:** Deep critique and synthesis; do not implement
**Primary objective:** Turn a broad, exciting idea into a coherent product thesis and decision agenda without prematurely shrinking it to an MVP.

## Assignment

Study this bundle, then conduct a thorough brainstorm with the user. Challenge assumptions, expose contradictions, propose stronger alternatives, and separate product identity from implementation enthusiasm.

Do not merely add features to the existing list. Determine what Ariadne fundamentally is, which primitives make it unique, what should remain outside its boundary, and which architecture preserves the option to evolve.

## One-paragraph brief

Ariadne aims to make long-lived, AI-assisted work durable, inspectable, and steerable. Today its accepted model centers on Projects, Workstreams, Project Brains, Context Packs, Open Loops, Agent Runs, and cross-project orientation. Earlier exploration imagines something broader: a private all-in-one management system spanning projects, email, RSS, knowledge, contacts, calendar, goals, habits, files, automation, and a proactive JARVIS-style assistant. Product must preserve local ownership, explicit trust, auditable agent action, and provider choice while using paid AI subscriptions through official local runtimes rather than ordinary metered APIs.

## Central unresolved choice

Two valid product centers compete:

### A. Project operating system

Projects remain Ariadne's organizing root. Email, feeds, people, notes, and calendar matter primarily when they support a Project or cross-project orientation.

Strengths:

- Sharp identity and differentiated promise.
- Existing domain model already coherent.
- Better scope control and clearer first user journey.
- Strong answer to chat fragmentation and lost AI context.

Risks:

- Personal information not tied to a Project becomes awkward.
- "JARVIS" vision may feel bolted on.
- Universal inbox and personal knowledge may inherit artificial project boundaries.

### B. Personal operating system

Ariadne coordinates several peer life/work domains. Projects are one important domain among Inbox, Knowledge, People, Time, Goals, and Automation.

Strengths:

- Matches original all-in-one ambition.
- Natural home for email, RSS, relationships, routines, and ambient assistance.
- Better basis for a general personal context graph.

Risks:

- Becomes vague, enormous, and hard to distinguish.
- Can degrade into a dashboard over disconnected mini-apps.
- Privacy, sync, ingestion, and permissions multiply before core value is proven.

Do not hide this decision with wording like "projects are central, but everything is included." Define the actual organizing root, navigation model, data ownership, and user promise.

## Accepted constraints

Treat these as established unless user explicitly revises them:

- Primary user is the **Solo Builder**; teams come later.
- Plan toward a cohesive long-range product, not only a narrow v1.
- Ariadne is project-centered rather than chat-centered in the current accepted model.
- Durable **Workstreams** organize **Threads**.
- **Project Brain** is curated operational memory; **Context Pack** is a scoped briefing.
- Memory has **Observed**, **Candidate**, and **Pinned** trust levels.
- **Project Registry** provides cross-project awareness.
- **Global Chat** queries and routes; it does not gain silent cross-project mutation authority.
- **Project Intake** produces an approved **Project Blueprint** before Project creation.
- User-editable **Playbooks** replace fixed project-type enums.
- **Open Loops** model unresolved work; **Work Views** render it; **Task Graph** models dependencies.
- **Agent** and **Agent Run** are distinct; runs must be attributable and auditable.
- **Command Center** manages attention; **Focus Queue** stays compact.
- Product is local-first and cloud-capable.
- Portable `.ariadne/` Project Control Folders coexist with app databases and indexes.
- Git is the first version-control integration; others are extension points.
- `feature/experiment` is not a product or migration baseline.

Exact definitions live in [`../CONTEXT.md`](../CONTEXT.md).

## Working architecture hypothesis

This is research output, not an accepted decision:

- Build a custom C#/.NET modular monolith instead of deeply forking a PM product.
- Evaluate ABP Framework against plain ASP.NET Core; do not assume ABP ceremony is free.
- Use PostgreSQL, EF Core, workers, SignalR, OpenAPI, and MCP-compatible tool boundaries.
- Prefer a TypeScript browser client when rich editors, canvas, graph, and email composition are core.
- Keep Blazor Web App as a serious all-C# alternative.
- Use Avalonia as a later native companion, not default browser UI.
- Reuse BlockSuite or another browser-native editor only after a focused integration spike.
- Run Codex, Claude, and Copilot through official subscription-authenticated local runtimes behind application-owned adapters.
- Use deterministic code and local models for high-volume, low-value work.
- Keep canonical data, permissions, approvals, and audit history in the .NET application.

## Research conclusions to challenge

1. No PM tool is a clean foundation for the entire dream app.
2. Huly is closest in feature shape and TypeScript orientation, but inheriting its distributed architecture may cost more than the reused product features save.
3. AFFiNE and BlockSuite are compelling for knowledge/canvas UX, not a complete management kernel.
4. Plane is strong when product stays primarily project management; it fights the broader personal-system direction.
5. Frappe is structurally attractive but conflicts with TypeScript/.NET preference.
6. A custom .NET system gives strong domain, integration, automation, and safety foundations, but gives up much of an existing product's UX and feature inventory.
7. Subscription AI is viable through Codex, Claude Agent SDK/CLI, and GitHub Copilot SDK, but it is policy-sensitive, quota-bound, local-runtime-oriented, and not equivalent to a general API.

## Questions fresh brainstorm must answer

### Product identity

- What transformation does Ariadne own better than any project tracker, notes app, or chat client?
- Is Project the root, a peer domain, or one lens over a universal item graph?
- Which personal domains are core, adjacent, or explicitly external?
- What does "JARVIS" mean in observable behavior rather than branding?

### Information model

- Can Project Brain, Project Registry, and a candidate universal Item/Relationship graph coexist without two competing sources of truth?
- Which facts belong in portable Project Control Folders versus the global application store?
- How should provenance, confidence, temporality, and contradictions work?
- What is a durable artifact, decision, commitment, or memory?

### Experience

- What should a user see in the first 30 seconds?
- Are Global Ask/Search, Focus Queue, Project Pulse, and Recent Activity the right Command Center modules?
- How do quick capture, universal inbox, project intake, and "continue where I left off" connect?
- Which interactions require a desktop companion?

### Agency and trust

- What may an agent read, suggest, draft, apply, execute, or publish?
- When is approval mandatory, and when can standing policy safely replace approval?
- How are Agent Runs resumed, audited, replayed, compensated, or rolled back?
- How does the product remain useful when every subscription agent is unavailable?

### Foundation

- Does a Huly extension spike disprove the custom-build conclusion?
- Does ABP materially accelerate Ariadne, or mainly add structure?
- Does the UI need TypeScript at its center, or is Blazor plus isolated web components enough?
- Which decisions need evidence from prototypes before architecture selection?

Full ordered list: [`planning/open-questions.md`](planning/open-questions.md).

## Requested output from fresh agent

Produce:

1. Three distinct product theses, each with organizing root, core user loop, differentiation, exclusions, and failure mode.
2. Recommended thesis plus strongest argument against it.
3. Capability map labeled core, enabling, optional, and excluded.
4. Proposed domain model changes, explicitly preserving or revising canonical terms.
5. Two credible architecture directions: Huly-based and custom .NET-based.
6. Decision dependency graph showing which questions must be answered first.
7. A sequence of evidence-producing spikes; no feature roadmap until major foundation risks are tested.
8. List of assumptions that require current external verification.

## Guardrails

- Do not turn brainstorming into implementation tickets.
- Do not treat current technology preferences as product requirements without tracing their value.
- Do not call a recommendation "decided" unless user accepts it.
- Do not assume consumer subscriptions provide unlimited or unattended inference.
- Do not propose browser scraping or extraction of vendor session credentials.
- Do not make every entity generic merely to enable AI; preserve meaningful domain rules.
- Do not make AI the canonical data owner.
- Do not design microservices before a proven scaling or isolation need.
- Do not let local-first become a slogan; define offline, sync, recovery, portability, and authority semantics.

## Best next question

Start here:

> If every secondary feature disappeared, which loss would make Ariadne no longer worth building: durable project continuity, a unified personal information system, or a proactive agent that can act across both?

Answer determines product center before UI and stack debates continue.
