# Foundation Landscape

**Status:** Research synthesis; no foundation selected

**Snapshot date:** Source conversation and focused recheck, 13 July 2026
**Selection scope:** Technical and product fit. Licensing was explicitly excluded from original comparison and is not used to rank candidates here.

## Executive conclusion

Research started with "which open-source PM tool should be forked?" It ended with a different question:

> Which foundation allows Ariadne to add new application domains without continually fighting assumptions of the original product?

No reviewed PM product cleanly satisfies the full vision. Three foundation strategies remain credible:

1. **Huly platform fork or extension:** maximum existing feature reuse and TypeScript alignment; maximum inherited complexity and upstream risk.
2. **Custom .NET modular application:** strongest control over domain, integrations, policy, desktop, and long-term evolution; maximum product/UI work.
3. **Knowledge-first shell around AFFiNE/BlockSuite:** best editor and canvas starting point; weak foundation for project operations, connectors, and governed actions.

Current working hypothesis favors custom .NET, with Huly retained as the strongest competing experiment. No decision should be made without the vertical spikes in [`../planning/validation-spikes.md`](../planning/validation-spikes.md).

## How evaluation changed

### Phase 1: project-management product

Initial research compared 35+ open-source project and work-management tools. Strong category leaders included:

- Plane for modern software/product work;
- OpenProject for structured enterprise PM;
- Leantime for strategy through execution;
- OneDev for code, CI, issues, and AI teammates;
- Wekan or Vikunja for lightweight work;
- Worklenz for client work and capacity;
- ERPNext or Dolibarr when work connects to business operations;
- AppFlowy or AFFiNE for knowledge-centered planning.

### Phase 2: all-in-one personal management system

Once projects became only one possible part of email, feeds, knowledge, people, calendar, automation, and agents, product depth mattered less than platform extensibility. Frappe Framework became first recommendation because its installable apps, DocTypes, jobs, permissions, and APIs offer a general application kernel.

### Phase 3: TypeScript preference

Frappe's Python/JavaScript center conflicted with desired TypeScript ecosystem. Recommendation shifted to Huly because Huly describes itself as a business-application platform and already spans projects, chat, CRM, HR, ATS, documents, mail, calendar, contacts, inbox, and AI-related plugins.

### Phase 4: .NET evaluation

C#/.NET offered a stronger fit for long-lived domain logic, integrations, background processing, desktop capabilities, deterministic workflows, and agent governance. ABP emerged as a possible application framework. TypeScript remained favored for rich browser UI; Avalonia became a candidate desktop companion.

### Phase 5: subscription-backed AI

User does not want normal API-metered model usage. That shifts AI integration toward local, officially authenticated Codex, Claude, and Copilot runtimes. .NET remains viable because these runtimes can be supervised through SDKs or local protocols while business logic stays in C#.

## Evaluation criteria for Ariadne

Traditional PM feature count is insufficient. A foundation should be judged on:

| Criterion | Question |
| --- | --- |
| Product-center fit | Does architecture assume issues/projects, documents, ERP records, or general application modules? |
| Domain extensibility | Can entirely new bounded domains be added without invasive core edits? |
| Language fit | Does codebase match desired C#/.NET and TypeScript skills? |
| Operational cost | Can one developer understand, run, test, migrate, and recover it? |
| Local-first potential | Can data remain inspectable, portable, and useful without mandatory vendor cloud? |
| Integration substrate | Are jobs, events, auth, permissions, files, search, and APIs already solved? |
| Rich-content potential | Can product support documents, email, canvas, graphs, and dashboards? |
| AI boundary | Can agents use typed, permissioned tools without owning canonical data? |
| Upstream independence | What happens if maintainers, hosted service, release model, or product direction changes? |
| Simplification path | Can unused domains and infrastructure be removed, or only disabled? |

## Language conclusion

TypeScript preference matters for a codebase expected to span UI, API contracts, background events, plugins, and agent tools. Its value is compile-time contracts, editor navigation, and safer refactoring—not that JavaScript is obsolete. TypeScript types disappear at runtime, so email payloads, RSS, webhooks, imported documents, and model/tool output still require runtime schemas.

C# offers similarly strong compile-time contracts plus runtime type metadata, mature asynchronous services, background workers, and a natural path to desktop tooling. Research therefore does not seek one language everywhere. Current split uses each ecosystem where it creates most leverage: C# for durable application behavior, TypeScript for rich browser behavior, and TypeScript/Python only in replaceable agent or specialist sidecars.

## Shortlist analysis

### Huly Platform

**Best case:** fork or compose a TypeScript/Svelte business-application platform already close to Ariadne's feature inventory.

Relevant strengths:

- Official repository calls Huly a framework for business applications and includes Chat, Project Management, CRM, HRM, and ATS.
- Plugin/package structure covers many desired domains.
- Typed API supports integrations and custom applications.
- Existing real-time collaboration, documents, inbox, mail, contacts, notifications, search, and activity remove years of product work.
- Repository currently reports roughly 61.5% TypeScript and 33.5% Svelte.

Material costs:

- Full source build uses Rush, multiple build/package phases, Docker, and numerous services.
- Official repository says a full WSL deployment uses slightly more than 35 GB and built source/artifacts about 4.5 GB.
- Current self-host overview describes 14 cooperating services; development variants reference additional optional services. Exact counts vary by deployment and should not be reduced to one memorable number.
- Core transaction, collaboration, indexing, storage, and UI concepts require substantial learning before safe divergence.
- Official repository currently announces hosted Huly shutdown expected 20 July 2026, while stating self-hosted deployments are unaffected. This is a sustainability signal, not proof the codebase is unhealthy.
- Removing HR/ATS/other domains may be harder than composing only desired parts.

Assessment: closest existing product to end-state shape, but high risk for a solo builder. Huly wins only if a vertical feature can be added mostly through new packages/plugins and its retained features outweigh operating cost.

Primary sources: [Huly platform repository](https://github.com/hcengineering/platform), [self-host architecture overview](https://github.com/hcengineering/huly-selfhost/blob/main/ARCHITECTURE_OVERVIEW.md).

### AFFiNE and BlockSuite

**Best case:** local-first knowledge workspace plus reusable editor/canvas technology.

Relevant strengths:

- AFFiNE combines documents, canvases, tables, planning, collaboration, local-first positioning, and AI.
- TypeScript-heavy ecosystem matches rich-web goals.
- BlockSuite is maintained as an editor toolkit independent from AFFiNE, using web components and Yjs/CRDT concepts.
- Strong basis for block notes, whiteboards, embedded tasks, visual reports, and knowledge-heavy Projects.

Material costs:

- AFFiNE's center remains knowledge and creation, not governed project operations or arbitrary application domains.
- Email sync, RSS, scheduling, approvals, automation, project lifecycle, and typed domain services would still be major additions.
- A rich editor should not become the application kernel.
- CRDT and collaborative document decisions can spread complexity through storage and sync architecture.

Assessment: BlockSuite is a high-value component candidate after an integration spike. AFFiNE is a stronger foundation only if product center becomes personal knowledge rather than Project Operations.

Primary sources: [AFFiNE repository](https://github.com/toeverything/AFFiNE), [BlockSuite repository](https://github.com/toeverything/blocksuite).

### Plane

**Best case:** fork a polished modern PM product.

Relevant strengths:

- Strong issues, cycles, modules, views, pages, analytics, and modern UX.
- Large community and clear software/product-team workflows.
- Useful interaction patterns for work views, planning, and navigation.

Material costs:

- Product center is work items, cycles, modules, and roadmaps.
- Backend is not full-stack TypeScript or .NET.
- Email, personal knowledge, relationships, routines, and general automation would orbit project-management assumptions.

Assessment: excellent only if Ariadne narrows to "AI-native project management." Reference implementation and UX inspiration otherwise.

Primary source: [Plane repository](https://github.com/makeplane/plane).

### Frappe Framework and ERPNext

**Best case:** general application framework with generated data, admin UI, permissions, jobs, hooks, and installable apps.

Relevant strengths:

- DocTypes make new entities fast to model and expose.
- Mature infrastructure for authentication, permissions, files, jobs, events, APIs, reports, and integrations.
- Ecosystem proves support for ERP, CRM, helpdesk, wiki, drive, analytics, and education domains.
- ERPNext can supply project and business modules without being the product identity.

Material costs:

- Python and JavaScript/Vue ecosystem conflicts with stated C#/.NET and TypeScript preference.
- Generated/admin-oriented UI may not fit desired premium interaction model.
- ERP concepts can leak into personal-product design if reused indiscriminately.

Assessment: architectural lesson more than chosen foundation. Its modular application model informs what Ariadne needs.

Primary sources: [Frappe Framework](https://github.com/frappe/frappe), [ERPNext](https://github.com/frappe/erpnext).

### ABP Framework or plain ASP.NET Core

**Best case:** create Ariadne around its own domain while reusing mature .NET application infrastructure.

Relevant strengths:

- ABP supports modules with entities, services, database integration, APIs, and UI components.
- Infrastructure includes authentication/authorization, events, background jobs/workers, audit logging, object storage, auto REST APIs, and multiple UI/database options.
- Modules can be extended and, in some configurations, loaded as plugins.
- .NET 10 is current LTS through November 2028.
- Plain ASP.NET Core remains an escape hatch if ABP's conventions cost more than they save.

Material costs:

- No existing Ariadne product UX, PM feature set, editor, inbox, or connector suite.
- ABP is opinionated and can add DDD layers, conventions, multi-tenancy concepts, and ceremony.
- "Plugin support" does not solve schema, migration, versioning, or isolation automatically.
- Custom build increases time before product-learning feedback.

Assessment: current best foundation hypothesis because it optimizes long-term domain control rather than immediate feature count. Must be compared against plain ASP.NET Core in a real slice.

Primary sources: [ABP documentation](https://abp.io/docs/latest/), [ABP modularity](https://abp.io/docs/latest/framework/architecture/modularity/basics), [ABP source](https://github.com/abpframework/abp), [.NET support policy](https://learn.microsoft.com/en-us/dotnet/core/releases-and-support).

### AppFlowy

Strengths: local-first/offline orientation, documents, databases, boards, desktop/mobile clients, and AI. Weakness: Flutter/Dart and Rust conflict with desired stack, while application extensibility is less general than Frappe/ABP. Useful product reference, not current foundation.

Primary source: [AppFlowy repository](https://github.com/AppFlowy-IO/AppFlowy).

### OpenProject, Leantime, and mature PM systems

These remain important reference systems:

- OpenProject for portfolios, Gantt, cost/time, meetings, agile methods, and permissions.
- Leantime for goals, canvases, roadmaps, risks, retrospectives, and strategy-to-execution.
- Redmine for long-lived configurability and plugin ecosystems.
- ProjeQtOr and LibrePlan for resource, cost, portfolio, risk, and traditional planning depth.

They demonstrate PM capabilities Ariadne may eventually need, but none is a natural foundation for the broader personal-system and preferred-language direction.

## Historical discovery inventory

Star counts below are rounded values recorded in source conversation on 13 July 2026. They are discovery aids, not current quality signals. Canonical repositories outside GitHub show `N/A`. Product health, license, edition boundaries, and AI capabilities must be rechecked.

### Dedicated project and work management

| Tool | Historical stars | Why it mattered in research |
| --- | ---: | --- |
| Plane | ~54.4k | Modern Jira/Linear alternative; strongest PM-first UX candidate. |
| Huly | ~26.9k | Closest all-in-one application platform; strongest TS fork candidate. |
| OpenProject | ~15.6k | Deep traditional/agile PM, portfolios, costs, permissions. |
| Leantime | ~10.7k | Strategy, goals, canvases, roadmaps, and delivery together. |
| Taiga | 839 backend / 376 frontend | Clean Scrum/Kanban and user-story model; split repositories. |
| Vikunja | ~4.7k | Simpler lists, boards, Gantt, calendar, recurring tasks, CalDAV. |
| Wekan | ~21k | Mature focused Trello-style Kanban. |
| Kanboard | ~9.7k | Minimal, low-maintenance board with plugins/API. |
| Worklenz | ~3.1k | Agencies: capacity, client access, budgets, profitability, time. |
| Redmine | ~6k | Mature customizable tracker, workflows, time, wiki, SCM, plugins. |
| ProjeQtOr | N/A | Deep PPM: portfolio, resource, skill, risk, cost, baselines. |
| Focalboard | ~26.3k | Historically strong boards; source conversation marked unmaintained. |
| LibrePlan | 347 | Multi-project resources, Monte Carlo, earned value, cost. |

### Developer-centric tracking and ALM

| Tool | Historical stars | Why it mattered in research |
| --- | ---: | --- |
| Gitea | ~56.8k | Lightweight forge with issues, boards, PRs, wiki, actions. |
| GitLab CE mirror | ~24.6k | Comprehensive software lifecycle; heavier operations and open-core boundaries. |
| OneDev | ~15.1k | Integrated Git, CI/CD, issues, service desk, time, AI teammates. |
| Tuleap | ~1.1k | Requirements, tests, traceability, regulated engineering. |
| Forgejo | N/A | Community-governed copyleft forge. |
| Phorge | 191 | Phabricator continuation for code review and project work. |
| MantisBT | ~1.8k | Focused mature bug tracking. |
| Bugzilla | 840 | Large-scale defect workflows and advanced search. |
| Trac | 541 | Small ticket/wiki/repository system with plugins. |
| Apache Allura | 146 | Infrastructure for multi-project software forges. |

### Business suites, workspaces, and personal tools

| Tool | Historical stars | Why it mattered in research |
| --- | ---: | --- |
| ERPNext | ~36.8k | Projects integrated with customers, billing, staffing, and operations. |
| Odoo Community | ~53k | Broad business-app ecosystem and modularity lessons. |
| Dolibarr | ~7.4k | Approachable SMB projects, CRM, invoicing, inventory, APIs. |
| ProjectLibre | N/A | Traditional desktop Microsoft Project alternative. |
| GanttProject | ~1.1k | Offline Gantt/PERT scheduling and resource load. |
| Super Productivity | ~20.5k | Strong personal execution layer over team issue trackers. |
| Taskwarrior | ~6k | Scriptable keyboard-first personal tasks. |
| AppFlowy | ~73.7k | Local-first documents/databases/boards/AI. |
| AFFiNE | ~70.4k | Local-first documents, canvas, tables, visual planning, AI. |

### Experimental AI-native tools

| Tool | Historical stars | Research posture |
| --- | ---: | --- |
| Plexo | ~60 | AI suggestions and autonomous task generation; experimental. |
| Doable | ~59 | Conversational project operations; extremely early. |
| taskNebula | ~36 | AI drafting, per-issue assistant, approval gates, audit; tiny community. |

### Source-available near-misses

| Tool | Historical stars | Research posture |
| --- | ---: | --- |
| Planka | ~12.2k | Polished real-time Kanban; excluded from strict open-source list by current license structure. |
| Taskosaur | ~523 | Conversational AI, sprints, dependencies, time; source-available license. |

## What to borrow even if nothing is forked

| Source | Design lesson |
| --- | --- |
| Plane | Modern work-item navigation, views, cycles, and fast issue interactions. |
| OpenProject / ProjeQtOr / LibrePlan | Dependencies, resources, costs, baselines, portfolio, and audit depth. |
| Leantime | Connect strategy, goals, risks, and delivery. |
| Huly | Domain composition, activity, communications, real-time collaboration, typed integration surface. |
| AFFiNE / BlockSuite | Documents and canvas as programmable product surfaces. |
| Frappe | Metadata-driven domain creation and installable application model. |
| ERPNext / Dolibarr | Connect project activity to real-world contacts, time, money, and operations. |
| Super Productivity | Personal focus layer over larger systems. |
| OneDev / GitLab / Gitea | Code-hosting events as project operations, not separate noise. |
| Worklenz | Capacity, client boundaries, profitability, and service-work reporting. |

## Decision framing

Foundation choice should not be "which repository has most features?" It should answer:

1. Which product thesis is selected?
2. Which capabilities must be first-class rather than integrated?
3. Which inherited complexity can one developer realistically own?
4. Which boundaries are hardest to change later?
5. Which option survives upstream or vendor changes?
6. Which option can demonstrate the core user loop fastest without locking the wrong model?

## Current recommendation

Keep two candidates alive until evidence exists:

- **Custom .NET/ASP.NET Core or ABP modular monolith** as control-oriented favorite.
- **Huly extension/fork** as reuse-oriented challenger.

Run the same RSS-to-inbox-to-Project-to-agent-approval vertical slice in both. Measure code touched, concepts learned, services required, testability, recovery, and how much existing UX becomes useful. Choose based on observed friction, not architectural aesthetics.
