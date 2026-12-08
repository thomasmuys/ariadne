# ADR-0001: Local-First and Cloud-Capable

**Status:** Accepted
**Scope:** Product data ownership and deployment direction

## Context

Ariadne will contain durable Projects, private knowledge, files, decisions, memory, integrations, and AI activity. A cloud-only service would simplify deployment and synchronized access, but would make continued use, recovery, and provider independence depend on one hosted service.

Solo Builder should be able to inspect and recover core Project state on owned infrastructure. At same time, architecture should not prevent future hosted, remote, or multi-device use.

## Decision

Ariadne is local-first by default and cloud-capable.

- Projects, core metadata, and operational history must remain recoverable without mandatory vendor cloud.
- Local mode is a first-class supported mode, not development fallback.
- Cloud-hosted mode may exist later using same logical domain model.
- AI providers and agent runtimes remain interchangeable edges.
- Cloud must not become only viable mode.

This ADR does not yet decide whether local-first means offline writes, automatic multi-device sync, or CRDTs. Those require explicit follow-up decisions.

## Consequences

Positive:

- user ownership and long-term durability;
- offline resilience potential;
- private local agent and file integration;
- reduced dependence on one hosted business;
- easier export, backup, and project portability.

Costs:

- local installation, upgrades, backup, and diagnostics;
- harder authentication and connector setup;
- sync/conflict complexity if multi-device writes are supported;
- platform differences across Windows, macOS, and Linux;
- need to distinguish local secrets from portable Project data.

## Invariants

- Hosted features cannot make local Project data unreadable by default.
- Derived indexes can be rebuilt or clearly identified as non-portable.
- Subscription/runtime credentials stay under official runtime or secure local storage ownership.
- Local and hosted adapters preserve domain semantics even if storage implementation differs.

## Follow-up decisions

- Exact offline guarantees.
- Multi-device sync and conflict model.
- Encryption at rest.
- Backup/restore UX and retention.
- Local bridge protocol for hosted/home-server mode.
- Portable format for personal cross-project data.

Validation: [`../planning/validation-spikes.md`](../planning/validation-spikes.md), Spikes 8 and 9.
