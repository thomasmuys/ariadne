# Product Documentation

This directory owns Ariadne's intended product shape. It describes what the product should accomplish and why; architecture documents describe how it might be built.

## Documents

- [`vision.md`](vision.md): long-range thesis, product promise, principles, boundaries, and scope tension.
- [`capability-map.md`](capability-map.md): capability domains, user journeys, product primitives, and progression toward proactive assistance.
- [`../../CONTEXT.md`](../../CONTEXT.md): canonical accepted domain definitions and relationships.
- [`../planning/decision-register.md`](../planning/decision-register.md): exact acceptance state of product choices.
- [`../planning/open-questions.md`](../planning/open-questions.md): unresolved product questions.

## Ownership rules

- `CONTEXT.md` defines accepted nouns and relationships; this directory must not redefine them casually.
- Vision may contain candidate product boundaries, but candidates must be labeled.
- Capability map may be broad; inclusion there does not imply roadmap commitment.
- Accepted decisions live in decision register.
- Hard-to-reverse implementation decisions live in ADRs, not product docs.

## Product design standard

Stable capability specifications should eventually state:

- user problem and promised outcome;
- domain objects and ownership;
- entry points and primary journeys;
- states, transitions, and invariants;
- permissions, approval, and failure behavior;
- provenance, audit, and recovery requirements;
- local, offline, and cloud behavior;
- integration boundaries;
- open questions and evidence required.

Current documents intentionally remain pre-specification research.
