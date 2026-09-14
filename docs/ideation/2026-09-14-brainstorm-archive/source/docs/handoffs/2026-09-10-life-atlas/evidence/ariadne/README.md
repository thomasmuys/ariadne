# Ariadne

Ariadne is a research-stage concept for an AI project operating system: one durable place where a solo builder can understand, continue, and steer projects without reconstructing intent from scattered chats, files, tasks, and agent runs.

The larger ambition may extend beyond projects into a personal operating system for email, feeds, knowledge, calendar, goals, automation, and a proactive "JARVIS"-style assistant. Whether projects remain the product's center or become one domain inside that broader system is the most important unresolved product question.

No application implementation is selected yet. Repository currently contains planning material and reference submodules only; submodules are intentionally outside this documentation pass.

## Start here

1. [`docs/README.md`](docs/README.md) — bundle map, status vocabulary, and reading order.
2. [`docs/ariadne-planning-handoff.md`](docs/ariadne-planning-handoff.md) — brief for a fresh brainstorming agent.
3. [`docs/product/vision.md`](docs/product/vision.md) — long-range product thesis and product boundaries.
4. [`CONTEXT.md`](CONTEXT.md) — canonical accepted domain language.
5. [`docs/planning/decision-register.md`](docs/planning/decision-register.md) — accepted decisions, hypotheses, proposals, and rejected directions.

## Current research conclusion

No reviewed open-source project-management product is an obvious foundation for the full idea. Project trackers are too project-centric; knowledge tools are too knowledge-centric; broad platforms either impose another ecosystem or substantial operational complexity.

Current working architecture—not an accepted decision—is:

- C#/.NET modular monolith for domain logic, data, integrations, automation, permissions, and agent governance.
- TypeScript web client for browser-native editors, canvases, graphs, and other rich interaction.
- Optional Avalonia desktop companion for local files, quick capture, tray, voice, notifications, and offline work.
- Local, subscription-authenticated agent runtimes behind replaceable adapters; no consumer-site scraping and no assumption that a subscription is a general-purpose API.
- PostgreSQL and local indexes for operational data, plus portable `.ariadne/` Project Control Folders for durable project metadata.

See [`docs/architecture/system-blueprint.md`](docs/architecture/system-blueprint.md) and [`docs/architecture/subscription-agent-runtimes.md`](docs/architecture/subscription-agent-runtimes.md) for rationale and unresolved risks.

## Documentation policy

- Accepted facts must not be mixed with proposals.
- `CONTEXT.md` owns canonical definitions; other docs link to it.
- ADRs capture selected, hard-to-reverse architectural decisions only.
- Volatile vendor, product, SDK, subscription, and repository facts require revalidation before implementation.
- Licensing was intentionally excluded from foundation ranking in the source conversation. It remains mandatory due diligence before distribution or reuse.
