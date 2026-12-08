# Ariadne

Ariadne exists to make projects durable, inspectable, and steerable across AI-assisted work.

> **Status:** Canonical accepted domain language. This file defines terms and relationships; it is not a feature specification or complete architecture. Candidate concepts such as Universal Inbox, Source Record, Relationship Graph, Decision Ledger, and Artifact Registry remain outside this glossary until accepted.

When this glossary conflicts with a newer explicit user decision, update both this file and `docs/planning/decision-register.md` rather than redefining terms elsewhere.

## Language

**Ariadne**:
An AI project operating system centered on durable projects rather than individual chats.
_Avoid_: Chat app, task tracker

**Project**:
A durable container for goals, files, chats, agents, plans, decisions, tasks, automation, memory, and outputs.
_Avoid_: Workspace, folder, chat

**Project Intake**:
An interactive creation flow that turns a vague idea into an approved project blueprint.
_Avoid_: New project button, global chat, project thread

**Project Blueprint**:
A proposed project definition reviewed before a project is created.
_Avoid_: Project, template, prompt

**Playbook**:
A reusable operating pattern for starting or running a kind of project.
_Avoid_: Project type, template, checklist

**Playbook Studio**:
An agent-assisted editor for creating, refining, and extracting playbooks.
_Avoid_: Global chat, project intake, template editor

**Project Control Folder**:
A portable `.ariadne/` folder inside a project that stores human-readable Ariadne metadata.
_Avoid_: App database, cache, workspace folder

**Project Registry**:
A cross-project index of projects, workstreams, topics, memories, decisions, artifacts, and threads.
_Avoid_: Global chat, project brain, app database

**Global Chat**:
A cross-project query and routing interface over the project registry.
_Avoid_: Execution context, project brain, project thread

**Command Center**:
The global operating view for a solo builder across all projects.
_Avoid_: Landing page, analytics dashboard, project list

**Navigation Sidebar**:
The persistent app navigation shell for global destinations and project access.
_Avoid_: Project list, command center, settings panel

**Focus Queue**:
A compact ranked list of project items needing user attention.
_Avoid_: Task list, notification feed, dashboard widget

**Project Operations**:
The practice of keeping a project's intent, context, decisions, work, AI activity, artifacts, and next actions coherent over time.
_Avoid_: Project management, project stewardship, project command

**Workstream**:
A durable effort inside a project that groups related threads, tasks, artifacts, and decisions around one outcome.
_Avoid_: Chat, session, run

**Open Loop**:
An unresolved task, question, risk, blocker, follow-up, promise, waiting item, or decision needing closure.
_Avoid_: Task, issue, todo

**Work View**:
A project-specific view for inspecting and managing open loops.
_Avoid_: Task graph, kanban board, fixed workflow

**Task Graph**:
The dependency model connecting open loops that block, inform, or depend on each other.
_Avoid_: Work view, flat todo list

**Thread**:
A conversation with one or more AI agents inside a workstream.
_Avoid_: Workstream, session, project

**Agent**:
A reusable AI role and capability configuration.
_Avoid_: Agent run, thread, model

**Agent Run**:
One auditable execution by an agent.
_Avoid_: Agent, thread, automation

**Project Brain**:
The durable, curated operational memory of a project.
_Avoid_: Chat history, raw transcript, file index

**Context Pack**:
A scoped briefing generated from the project brain for a thread or agent run.
_Avoid_: Project brain, prompt, full context dump

**Observed Memory**:
A sourced project-brain entry captured from project activity but not yet endorsed as durable truth.
_Avoid_: Pinned memory, candidate memory, raw transcript

**Candidate Memory**:
A suggested project-brain entry that needs review, confidence, or aging before it can steer future work.
_Avoid_: Pinned memory, observed memory

**Pinned Memory**:
A user-approved project-brain entry treated as durable truth for future work.
_Avoid_: Candidate memory, observed memory

**Solo Builder**:
A person using Ariadne to manage many personal projects and AI-assisted work streams.
_Avoid_: Team, organization, customer

## Relationships

- **Ariadne** manages one or more **Projects**
- **Command Center** summarizes one or more **Projects**
- **Command Center** contains exactly one **Focus Queue**
- **Navigation Sidebar** provides access to **Command Center**, **Global Chat**, **Projects**, **Playbooks**, agents, and settings
- A **Focus Queue** references zero or more **Open Loops**, memories, decisions, workstreams, agent runs, or artifacts
- **Ariadne** has exactly one **Project Registry**
- **Global Chat** queries exactly one **Project Registry**
- A **Project Registry** indexes one or more **Projects**
- **Project Intake** produces exactly one **Project Blueprint**
- An approved **Project Blueprint** creates exactly one **Project**
- A **Project Blueprint** may reference one or more **Playbooks**
- A **Project** may use one primary **Playbook** and zero or more supporting **Playbooks**
- **Playbook Studio** creates and changes **Playbooks**
- A **Project** has zero or one **Project Control Folder**
- A **Project** contains zero or more **Workstreams**, agents, plans, decisions, tasks, automation rules, memory entries, and outputs
- **Project Operations** happens inside exactly one **Project**
- A **Workstream** belongs to exactly one **Project**
- A **Workstream** contains zero or more **Threads**
- A **Workstream** contains zero or more **Open Loops**
- A **Work View** displays zero or more **Open Loops**
- A **Task Graph** connects zero or more **Open Loops**
- A **Thread** belongs to exactly one **Workstream**
- An **Agent** performs zero or more **Agent Runs**
- An **Agent Run** belongs to exactly one **Thread** or automation
- An **Agent Run** uses exactly one **Context Pack**
- A **Project** has exactly one **Project Brain**
- A **Project Brain** produces zero or more **Context Packs**
- A **Project Brain** contains **Observed Memory**, **Candidate Memory**, and **Pinned Memory**
- A **Context Pack** serves exactly one **Thread** or agent run
- A **Solo Builder** owns one or more **Projects**

## Example Dialogue

> **Dev:** "Should a new chat be created first?"
> **Domain expert:** "No. A **Solo Builder** starts with **Project Intake** or selects an existing **Project**. An approved **Project Blueprint** creates the **Project**, and the **Project Control Folder** keeps portable metadata. A **Thread** gets a **Context Pack** from the **Project Brain**, where **Pinned Memory** steers important work."

## Flagged Ambiguities

- "project" could mean only a filesystem folder or software repo. Resolved: **Project** is broader and may represent software, games, DIY work, research, or other long-lived efforts.
- ".ariadne/" could mean app cache or internal database. Resolved: use **Project Control Folder** for portable, human-readable project metadata.
- "global chat" could mean the cross-project data model. Resolved: use **Project Registry** for the cross-project index; global chat is only an interface over it.
- "global chat" could imply cross-project execution authority. Resolved: **Global Chat** supports query and routing; mutations require explicit handoff into a project or creation flow.
- "home screen" could imply static landing page or project list. Resolved: use **Command Center** for the global operating view across projects; "Home" may appear only as a navigation label.
- "sidebar" could mean only a project list. Resolved: use **Navigation Sidebar** for persistent app navigation, with projects as one customizable section.
- "focus queue" could become a full task manager. Resolved: **Focus Queue** stays compact with minimal inline actions; deeper actions open the relevant project or details.
- "project creation" could mean immediately creating folders and records. Resolved: **Project Intake** creates a **Project Blueprint** first; approval creates the **Project**.
- "project type" suggests a fixed enum. Resolved: use user-editable **Playbooks** as reusable operating patterns.
- "playbook creation" could be confused with project creation. Resolved: **Playbook Studio** creates reusable **Playbooks**; **Project Intake** creates **Project Blueprints**.
- "task" is too narrow for Ariadne's work model. Resolved: use **Open Loop** for unresolved work and **Work View** for project-specific displays such as kanban, checklist, timeline, or question board.
- "task graph" could imply a visible default UI. Resolved: **Task Graph** is the dependency model; **Work Views** decide how work appears.
- "agent" could mean both reusable role and one execution. Resolved: use **Agent** for role/capability config and **Agent Run** for one auditable execution.
- "project management" suggests corporate planning tools. Resolved: use **Project Operations** for Ariadne's broader continuity, context, AI activity, artifact, and next-action model.
- "chat" could mean the main organizing unit. Resolved: use **Thread** for conversations and **Workstream** for durable efforts.
- "project memory" could mean raw chat history. Resolved: use **Project Brain** for curated operational memory and **Context Pack** for scoped briefings generated from it.
- "memory" could imply all facts are equally trusted. Resolved: distinguish **Observed Memory**, **Candidate Memory**, and **Pinned Memory**.
