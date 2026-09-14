# Open Questions

**Purpose:** Order unresolved questions by leverage so fresh brainstorming does not begin with low-level stack preferences.

## Tier 1: product identity

These decisions shape almost everything below.

### Q1. What is indispensable value?

Candidate answers:

- durable project continuity;
- unified personal context;
- safe cross-domain agency;
- a deliberate combination with one clearly primary.

Test: if two of three disappeared, would remaining product still deserve name Ariadne?

### Q2. What is organizing root?

Options:

- Project;
- person/life context;
- universal Source Record/Item;
- no single root: several typed domains linked by context graph;
- layered model: general substrate, project-centered primary experience.

Need explicit answer for navigation, data authority, search, capture, and agent scope.

### Q3. Which domains are product versus integration?

For Email, RSS, Calendar, Contacts, Files, GitHub, Finance, and Home systems decide:

- Ariadne owns canonical record;
- Ariadne stores operational projection and source reference;
- Ariadne only searches/routes to external system;
- Ariadne can execute safe actions but not replace source UI.

Replacing every source app is likely unnecessary. Identify where native Ariadne workflow creates unique cross-domain value.

### Q4. What does JARVIS mean?

Specify observable outcomes:

- recall;
- orientation;
- recommendation;
- preparation;
- approval-gated execution;
- policy-based routine execution;
- proactive detection.

Which level makes product compelling? Which levels are unacceptable without stronger trust model?

## Tier 2: domain model and trust

### Q5. How do Project Brain and personal knowledge relate?

Options:

- Project Brain copies selected personal knowledge;
- Project Brain references global knowledge;
- context builder queries both with explicit source layers;
- personal knowledge exists only as another Project.

Need contradiction, deletion, privacy, and provenance behavior.

### Q6. Is Universal Item a real domain concept?

A generic envelope helps ingestion and search. Generic entity may destroy type safety and business rules.

Decide whether shared layer is:

- source envelope plus typed record reference;
- entity-component model;
- graph nodes with typed projections;
- ordinary typed tables plus search index only.

### Q7. What is memory truth model?

Observed/Candidate/Pinned is accepted, but details remain:

- who or what may promote memory;
- how confidence is calculated and shown;
- how memories expire or become stale;
- how contradictions and supersession work;
- whether Pinned Memory can be scoped and time-bounded;
- how source deletion affects derived memory;
- what enters Context Packs by default.

### Q8. What are Decision and Artifact semantics?

Need typed state and provenance without duplicating Git/files/docs. Define authoritative location, version, review, replacement, supersession, and relation to Agent Runs.

### Q9. What does Project lifecycle mean operationally?

Define effects of Paused, Completed, Abandoned, Archived, and Restored on:

- indexing;
- automation;
- agent access;
- Focus Queue;
- connectors;
- memory aging;
- final summaries and checkpoints;
- Project Control Folder.

## Tier 3: core experience

### Q10. What is first 30-second experience?

Should user land on:

- Command Center;
- Global Ask;
- continuation of last Workstream;
- Focus Queue;
- universal inbox;
- quick capture.

Clarify first-time, daily, and return-after-long-absence states.

### Q11. Are four Command Center modules correct?

Proposed: Global Ask/Search, Focus Queue, Project Pulse, Recent Activity.

For each define unique question answered, max visual weight, empty state, update cadence, and path into detail. Remove module if another can answer same question.

### Q12. What is Project Pulse?

Possible inputs:

- recent meaningful activity;
- credible next action;
- blocked/waiting Open Loops;
- stale decisions or workstreams;
- pending reviews;
- changed critical artifacts;
- goal movement;
- agent/automation failures.

Avoid a fake health score. User should see evidence and uncertainty.

### Q13. How does capture become context?

Design transition from quick capture/email/feed item into Project, Workstream, Open Loop, Knowledge, Person, or archive. Decide whether every item must be routed and who owns unresolved routing.

### Q14. What is minimum useful desktop companion?

Candidate: tray, quick capture, notifications, local files, local agent supervision. Validate whether web app plus background service is enough before building second UI.

## Tier 4: agency, safety, and resilience

### Q15. What is capability model?

Parked, but eventually define action risk across:

- data sensitivity;
- scope;
- reversibility;
- external side effects;
- user visibility;
- frequency;
- agent identity;
- tool and path;
- one-time versus standing permission.

Linear Read/Suggest/Draft/Apply/Execute/Publish labels may be presentation, not full policy model.

### Q16. What must always require approval?

Candidates:

- send/publish;
- delete;
- financial transaction;
- external communication;
- permission change;
- Pinned Memory mutation;
- bulk modification;
- shell/network tool beyond scoped sandbox.

Also define expiration, revocation, approval batching, and delayed completion.

### Q17. How does agent work survive interruption?

Need state model for start, stream, pause, approval wait, retry, resume, cancel, timeout, partial tool success, duplicate request, compensation, review, and archive.

### Q18. How useful is Ariadne without premium agents?

Define degraded product: capture, search, Projects, Work Views, deterministic automation, local embeddings, and manual review must remain viable.

### Q19. What data may leave device?

Define provider-specific context policy, redaction, project privacy mode, source sensitivity, local-only mode, and audit of data sent to model runtime.

## Tier 5: storage and local-first

### Q20. What exactly is local-first?

Need explicit answers:

- usable offline?
- writable offline?
- one device or multi-device?
- local data authoritative?
- cloud optional sync or hosting?
- how conflicts resolve?
- how secrets are stored?
- how backup and restore work?
- how external-source deletions propagate?

### Q21. Which data belongs in `.ariadne/`?

Candidate portable data: Project identity, purpose, goals, accepted decisions, Playbook refs, Workstream summaries, Pinned Memory, important artifact refs, schema version.

Likely external: credentials, raw email cache, indexes, embeddings, transient Agent Run events, large blobs.

Need schema, atomic writes, lock/concurrency, migration, Git friendliness, and partial-recovery design.

### Q22. Is Project Control Folder authority or export?

Current ADR calls it recovery-oriented source for durable Project metadata. Clarify two-way edits, conflict resolution, watcher behavior, and whether app DB may contain newer unflushed state.

### Q23. Where does cross-project/personal data live?

People, goals, inbox, agent registry, and personal knowledge cannot naturally belong to one Project folder. Decide portable global control data, app-only store, or export bundles.

## Tier 6: foundation and technology

### Q24. Huly or custom .NET?

Measure same vertical slice. Compare retained features, code touched, services, build/test time, extension seams, migration complexity, resource usage, and conceptual fit.

### Q25. ABP or plain ASP.NET Core?

Measure infrastructure removed versus abstractions added. Avoid choosing from documentation alone.

### Q26. TypeScript UI or Blazor?

Prototype one editor/canvas, one complex work view, one live Agent Run, keyboard navigation, and accessibility. Compare interop and contract friction.

### Q27. BlockSuite or another content layer?

Test persistence ownership, custom blocks, task embeds, canvas, export, accessibility, startup, bundle size, version migration, and non-collaborative local mode.

### Q28. What needs CRDT?

Local-first does not automatically mean every object needs CRDT. Decide based on multi-device concurrent editing. Simpler version/concurrency may fit first product.

### Q29. What is extension model?

Options:

- internal modules compiled together;
- trusted local plugins;
- process-isolated extensions;
- MCP tools only;
- public plugin ecosystem later.

Dynamic plugins introduce migrations, security, compatibility, and UI extension problems. Do not promise early.

## Tier 7: provider and subscription viability

### Q30. Are subscription runtimes valid for intended distribution?

Private single-user use currently fits best. Recheck vendor policy before any public distribution, unattended server, or per-user login flow.

### Q31. Can subscription quotas support desired cadence?

Estimate daily brief, inbox batches, research, coding, planning, and retries. Measure actual limits and latency. Design local/deterministic fallback.

### Q32. How are runtimes authenticated and supervised?

Official login only; no token extraction. Decide local process ownership, version pinning, updates, account switching, health, and sandbox.

### Q33. What is provider routing policy?

Need capability, privacy, availability, subscription capacity, latency, user preference, and measured-quality signals. Avoid hidden provider switching.

## Tier 8: later expansion

- What team model preserves Solo Builder simplicity?
- Which collaboration data needs CRDT and presence?
- What is hosted-service business model if subscriptions remain personal?
- What should finance, health, home, or voice integrations mean?
- What portable export represents entire Ariadne—not only Projects?

Do not solve these until product center and private single-user system are coherent.

## Recommended next-session sequence

1. Q1 indispensable value.
2. Q2 organizing root.
3. Q3 domain ownership versus integration.
4. Q4 JARVIS level.
5. Q10 first 30 seconds.
6. Q5/Q6 knowledge and universal model.
7. Q18 degraded operation.
8. Only then foundation spikes Q24–Q27.

This order keeps product architecture upstream of technology preference.
