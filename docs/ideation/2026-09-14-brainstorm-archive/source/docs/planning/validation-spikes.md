# Validation Spikes

**Status:** Proposed evidence plan, not delivery roadmap
**Goal:** Retire high-cost uncertainty before committing to foundation or data model.

## Rules

- Each spike answers one decision question.
- Throwaway code is allowed and expected.
- Use same scenario across competing stacks when comparing.
- Record setup time, concepts learned, code touched, services, tests, resource use, failure recovery, and migration friction.
- Do not keep a prototype because it exists; keep only evidence and intentionally adopted code.
- No spike may silently become architecture baseline.

## Spike 1: product thesis prototypes

**Question:** Project OS, personal OS, or layered model?

Create three low-fidelity interactive concepts using same user story:

> User returns after two weeks, receives an important email, recalls related prior research, decides next action, and delegates a bounded follow-up.

Variants:

1. Project-rooted navigation and data.
2. Personal domains as peers.
3. General context substrate with project-centered main experience.

Evaluate:

- where email initially belongs;
- how related knowledge appears;
- how user knows current scope;
- where action and memory are written;
- whether navigation feels coherent;
- which version best explains Ariadne in one sentence.

Exit: explicit product-center recommendation and strongest counterexample.

## Spike 2: shared source envelope versus typed domains

**Question:** Can integrations normalize data without generic-model trap?

Model Email, RSS Article, GitHub Issue, Note, Open Loop, Decision, and Agent Observation using:

- typed tables only;
- generic Item table;
- shared Source Record envelope plus typed records.

Run queries:

- all unreviewed external inputs mentioning a topic;
- tasks originating from email;
- decisions supported by articles;
- records involving one Person across Projects;
- source deletion and derived-memory impact.

Exit: selected model with invariants, migration implications, and queries that remain awkward.

## Spike 3: Huly vertical extension

**Question:** Can Huly deliver reuse without invasive change?

Scenario:

1. Subscribe to RSS feed.
2. Scheduled fetch stores article as new typed object.
3. Article appears in inbox.
4. Search indexes it.
5. Agent summarizes it.
6. Agent suggests related Project.
7. User approves relationship.
8. Run and provenance remain inspectable.

Measure:

- new versus modified packages;
- core transaction/model concepts required;
- number of services needed for minimum and full flow;
- local resources and clean setup time;
- migration and test approach;
- UI composition friction;
- search and permission reuse;
- removal/disable path for unrelated domains.

Failure signal: feature requires broad core edits, many always-on services, or domain compromises that outweigh reused UX.

## Spike 4: .NET vertical slice, ABP versus plain

**Question:** Does ABP materially accelerate Ariadne?

Implement same RSS flow twice with one web screen, one worker, one approval-gated action, provenance, and test.

Compare:

- code and project count;
- infrastructure supplied;
- module boundary clarity;
- API/client generation;
- background-job ergonomics;
- authorization and audit;
- local debugging;
- schema migration;
- test setup;
- effort to remove framework conventions.

Exit: ABP accepted, rejected, or constrained to selected infrastructure packages.

## Spike 5: rich UI stack

**Question:** TypeScript client or Blazor?

Build same screens:

- Project overview with Focus Queue and live Agent Run;
- block note containing embedded Open Loop;
- draggable Kanban view;
- knowledge relationship visualization;
- keyboard-first command/capture dialog.

Use one demanding browser-native component in each. Evaluate:

- accessibility and keyboard behavior;
- editor/canvas integration;
- live event handling;
- contract/type sharing;
- browser tests;
- bundle/startup;
- debugging;
- developer enjoyment and speed;
- amount of JavaScript interop in Blazor version.

Exit: chosen UI direction or clear rule for mixed rendering.

## Spike 6: BlockSuite fit

**Question:** Is BlockSuite reusable without owning Ariadne persistence?

Prototype:

- local document creation and reload;
- custom embedded Project/Open Loop block;
- canvas linking source, Decision, and task;
- export to durable human-readable form;
- schema upgrade between two custom-block versions;
- readonly rendering and indexing;
- screen reader and keyboard navigation check.

Exit: adopt, reject, or isolate behind editor abstraction. Record what data remains authoritative outside editor document.

## Spike 7: subscription Agent Host

**Question:** Can official subscription runtimes behave as safe replaceable adapters?

Build fake runtime first, then:

1. GitHub Copilot .NET SDK.
2. Codex app-server JSON-RPC.
3. Claude `-p`; Agent SDK sidecar only if needed.

Run same tasks:

- summarize a sourced article;
- propose Project relationship;
- request approval to create Open Loop;
- execute tool once;
- resume after delayed approval;
- survive runtime crash after tool success;
- hit simulated quota or expired login.

Measure:

- event fidelity;
- approval mapping;
- structured output reliability;
- duplicate-call behavior;
- authentication UX;
- non-code task quality;
- startup and response latency;
- protocol/version stability;
- ability to keep credentials opaque.

Exit: provider capability matrix and normalized Agent Run model.

## Spike 8: Project Control Folder round trip

**Question:** Is `.ariadne/` a credible portable authority?

Prototype schema for Project identity, purpose, Workstreams, accepted decisions, Pinned Memory, and artifact refs.

Test:

- create in app and inspect files;
- edit valid field externally and reconcile;
- create conflicting edits;
- interrupt write;
- upgrade schema;
- move Project to new machine;
- rebuild app projection/index;
- handle missing referenced artifact;
- store folder in Git without noisy churn.

Exit: per-field authority rules, atomic-write strategy, migration design, and recovery proof.

## Spike 9: local-first and multi-device boundary

**Question:** What level of offline/sync complexity is actually required?

Compare:

- local single-device only;
- home server as authority plus offline read cache;
- offline writes with operation queue;
- CRDT for documents only;
- broad CRDT/event-log model.

Use simultaneous edit of Project goal, block document, Open Loop state, and approval. Record conflict semantics users can understand.

Exit: explicit local-first definition and sync scope. Do not select CRDT by ideology.

## Spike 10: Command Center relevance

**Question:** Can Focus Queue and Project Pulse stay useful rather than noisy?

Create synthetic history for 20 heterogeneous Projects. Ask model/rules to generate candidate signals. User labels useful, irrelevant, duplicate, or wrongly ranked.

Test explanations:

- why item appears;
- evidence used;
- expected action;
- why urgency changed;
- how snooze/dismiss affects future ranking.

Exit: signal contracts, ranking inputs, maximum queue size, and definition of Project Pulse—or rejection of concept.

## Suggested order

1. Product thesis prototypes.
2. Shared envelope model.
3. Huly and .NET vertical slices in parallel comparison.
4. UI and BlockSuite.
5. Subscription Agent Host.
6. Project Control Folder.
7. Local-first/multi-device.
8. Command Center relevance.

Product center precedes foundation; foundation precedes detailed architecture; deterministic core precedes proactivity.
