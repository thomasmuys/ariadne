# Ariadne Research and Brainstorming Bundle

**Status:** Consolidated research input, 13 July 2026

**Purpose:** Give a fresh agent enough context to challenge and develop the product idea without rereading the full source conversation.
**Not:** An implementation specification, committed roadmap, or claim that every proposed capability belongs in one release.

## Recommended reading order

1. [`ariadne-planning-handoff.md`](ariadne-planning-handoff.md) — task brief for the next brainstorming agent.
2. [`product/vision.md`](product/vision.md) — product thesis, ambition, principles, and the central scope tension.
3. [`../CONTEXT.md`](../CONTEXT.md) — accepted domain language and relationships.
4. [`product/capability-map.md`](product/capability-map.md) — complete capability landscape and staged JARVIS progression.
5. [`research/foundation-landscape.md`](research/foundation-landscape.md) — open-source landscape and foundation analysis.
6. [`architecture/system-blueprint.md`](architecture/system-blueprint.md) — current .NET-centered architecture hypothesis.
7. [`architecture/subscription-agent-runtimes.md`](architecture/subscription-agent-runtimes.md) — subscription-backed AI constraints and provider adapters.
8. [`planning/decision-register.md`](planning/decision-register.md) and [`planning/open-questions.md`](planning/open-questions.md) — what is settled versus still open.
9. [`planning/validation-spikes.md`](planning/validation-spikes.md) — evidence-producing experiments that can retire major uncertainties.
10. [`adr/`](adr/) — accepted hard-to-reverse architecture decisions.

## Status vocabulary

Every material claim should fit one status:

| Status | Meaning |
| --- | --- |
| **Accepted** | User explicitly accepted it or existing canonical docs record it as a decision. Treat as a constraint until revised. |
| **Working hypothesis** | Current best direction, selected for deeper evaluation but not approved as final. |
| **Candidate** | Worth exploring; competes with other options. |
| **Open** | Requires a product or architecture decision. |
| **Parked** | Deliberately deferred; do not resolve casually. |
| **Rejected / superseded** | Considered and explicitly displaced for current planning. |
| **Historical snapshot** | Preserved research data that can age and must be rechecked before use. |

## Source hierarchy

When documents conflict, use this precedence:

1. User's latest explicit instruction.
2. Accepted entries in [`planning/decision-register.md`](planning/decision-register.md).
3. Canonical definitions in [`../CONTEXT.md`](../CONTEXT.md).
4. Accepted ADRs.
5. Current product and architecture documents.
6. Historical research and the referenced ChatGPT conversation.

This order prevents a speculative recommendation—such as using Huly, ABP, React, or Avalonia—from silently becoming a decision.

## Source basis and evidence quality

Bundle consolidates:

- Referenced ChatGPT conversation, [Open Source PM Tools](chatgpt-conversation://6a54f601-4bc0-83eb-8556-f207419ad450), covering 35+ open-source PM tools, foundation selection, TypeScript, .NET, UI options, agent SDKs, and subscription-backed AI.
- Original `CONTEXT.md`, product notes, decision register, and ADRs.
- Focused checks of official sources for volatile claims about .NET, ABP, Huly, BlockSuite, Codex, Claude, and GitHub Copilot.

The conversation's internal citation IDs are not portable. Historical star counts and broad product summaries are retained only as dated discovery data. Shortlisted platform and subscription claims use direct source links where practical. Revalidate them before architecture lock-in.

## Bundle map

### Product

- [`product/index.md`](product/index.md): product-document map and ownership rules.
- [`product/vision.md`](product/vision.md): north star and scope boundaries.
- [`product/capability-map.md`](product/capability-map.md): domains, primitives, journeys, and growth path.
- [`../CONTEXT.md`](../CONTEXT.md): glossary and relationship model.

### Research

- [`research/foundation-landscape.md`](research/foundation-landscape.md): candidates, evaluation chain, and research conclusion.

### Architecture

- [`architecture/system-blueprint.md`](architecture/system-blueprint.md): system decomposition and technology hypotheses.
- [`architecture/subscription-agent-runtimes.md`](architecture/subscription-agent-runtimes.md): subscription-based provider integration and operational limits.
- [`adr/0001-local-first-cloud-capable.md`](adr/0001-local-first-cloud-capable.md): local-first, cloud-capable decision.
- [`adr/0002-hybrid-project-storage.md`](adr/0002-hybrid-project-storage.md): portable project metadata plus application indexes.

### Planning and handoff

- [`ariadne-planning-handoff.md`](ariadne-planning-handoff.md): fresh-agent assignment.
- [`planning/decision-register.md`](planning/decision-register.md): decision state.
- [`planning/open-questions.md`](planning/open-questions.md): unresolved questions ordered by leverage.
- [`planning/validation-spikes.md`](planning/validation-spikes.md): proposed experiments and exit criteria.

## Deliberate exclusions

- Submodule code and architecture.
- Implementation planning, tickets, estimates, and delivery dates.
- Licensing comparison as a selection dimension.
- Detailed team, enterprise, billing, and public-SaaS requirements.
- A final UI framework, agent framework, or fork decision.

These are exclusions from this consolidation pass, not declarations that they never matter.
