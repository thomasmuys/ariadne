# Ariadne conversation review

Reviewed: 2026-09-09. Historical source evidence, not a new product specification.

Related: [[Projects/Ariadne|Ariadne]] and
[[Sources/Research/Ariadne platform options|Ariadne platform options]].

## Scope and provenance

This review covers all 11 human-root Codex conversations associated with the
Ariadne working directory in the local thread index, including its archived
planning conversation, plus the linked ChatGPT conversation **Open Source PM
Tools**. It does not claim to cover unrelated conversations outside that project
or histories unavailable on this computer.

The Codex rollouts were read without changing them. Human messages were separated
from injected environment information, tool results, and subagent notifications.
The computed inventory contains **58 human messages and 70 assistant final
replies** across the 11 roots. These are message counts, not decisions: one
autonomous implementation thread contains one human starting instruction and 14
assistant progress/completion replies. Tool logs and subagent reports were not
treated as user approvals.

The linked ChatGPT conversation has six user/assistant exchanges. Its complete
12-message snapshot is embedded in the first user message of **Consolidate PM
tools docs**, rather than being limited to the conversation tool's shorter reply
previews. That snapshot was used to recover the long replies; it represents what
was supplied to Codex on July 13, not a claim about later ChatGPT edits. All six
user messages and the complete assistant reply content were reviewed, using
smaller overlapping extracts where tool output was initially truncated. No
conversation-content gap remains within that snapshot. Vendor capabilities, popularity figures, pricing,
licenses, and support policies in those replies remain historical research
claims, not newly verified current facts.

The parent review also checked the 15 current Ariadne-authored Markdown documents.
No full conversation transcripts are stored in this vault. Exact thread titles
come from the thread reader where the raw local database instead contains the
opening prompt. Dates below are source UTC dates; late-evening messages can fall
on the following calendar day in Brussels.

## Conversation inventory

| Date, UTC | Exact title and source | Human / assistant final messages | What this contributes |
|---|---|---:|---|
| 2026-06-21 | **Create empty README** — `019eea5f-42af-7263-9a26-5f19ec51dd31` | 2 / 2 | Repository initialization and author correction; no product decision. |
| 2026-06-21 | **Brainstorm agentic OS app** — `019eeb60-ddc3-7212-9858-de92d55154be` | 4 / 4 | Original broad personal app, projects, integrated notes, media libraries, recall, and local-first preference. |
| 2026-06-21 | **Assess merger feasibility** — `019eeb73-5403-7342-bf68-7af75617a821` | 4 / 4 | Candidate open-source components and initial architectural recommendations. |
| 2026-06-30 | **Build cohesive AI app** — `019f1a22-6246-70e1-ad22-d938f457752d` | 2 / 2 | First implementation experiment and reported limitations. |
| 2026-07-01 | **Improve fresh agent prompt** — `019f1d7a-b693-7f92-a7ad-1049361f9490` | 9 / 9 | Cohesion, source preservation, durable development records, evolving backlog, and an experimental execution prompt. |
| 2026-07-01 | **Build Ariadne from refs** — `019f1e14-d123-70f0-82c1-0424c1f99f24` | 1 / 14 | Autonomous prototype work; progress reports do not establish adoption of its architecture. |
| 2026-07-02, archived | **Plan Ariadne roadmap** — `019f230f-b840-7bf1-a1bc-f5a9f1dbaff4` | 1 / 1 | Initial planning question with no recorded user answer. |
| 2026-07-02–09 | **Plan Ariadne roadmap** — `019f2420-b888-7f23-8468-d944fd96c1aa` | 29 / 28 | Main question-and-answer sequence establishing the historical domain and interface preferences. |
| 2026-07-09 | **Review planning handoff** — `019f4858-6d43-7883-9558-b32e7e232f58` | 3 / 3 | Explicit rejection of the experiment as a baseline; storage ownership and Git discussion left unfinished. |
| 2026-07-13–14 | **Consolidate PM tools docs** — `019f5cf7-493a-7542-83f5-44281125fc7a` | 2 / 2 | Documentation consolidation, complete embedded ChatGPT snapshot, fresh-agent exploration prompt. |
| 2026-07-14 | **Explore Ariadne product direction** — `019f5fd6-4e88-7f31-8ae5-4654e1e9e9a8` | 1 / 1 | Broad product identity exploration; its central question was never answered in this thread. |
| Snapshot supplied 2026-07-13 | [Open Source PM Tools](chatgpt-conversation://6a54f601-4bc0-83eb-8556-f207419ad450) | 6 / 6 | PM landscape, broader personal JARVIS ambition, language exploration, SDK concern, subscription preference. |

The two identically titled **Plan Ariadne roadmap** conversations are distinct.
The archived one contains only the starting prompt and first question; the
longer active one contains the substantive answers.

## What the user wanted before the AI harness took over the design

The earliest brainstorm already describes a personal home for many forms of
work: software and games, board games, DIY, hobbies, and personal or family
subjects. It explicitly asks for an integrated Obsidian-like note experience,
knowledge and media libraries including photos, videos, and documents, and
cross-project recall such as finding where a subject was discussed. The user
describes dissatisfaction with repeatedly trying new AI products that each have
useful features but omit others. The desired outcome is one cohesive personal
solution, initially an experiment for the user rather than a team product.
These are direct user statements, not deductions from a vendor comparison.
Source: **Brainstorm agentic OS app**, June 21.

The same conversation includes historical wishes for provider subscriptions,
embedded chats, a project representing Ariadne itself, tickets picked up by
agents, and a tested release/update flow. Those were part of the older
agentic-app ambition. They should not displace the September clarification that
reasoning and conversations stay in Codex or Claude while Ariadne holds and
shows the results.

The user initially said no cloud for now, then explicitly refined this to
local-first with a possible cloud-hosted option during the July planning.
The enduring preference is ownership and a useful local experience; an exact
sync or hosting design was not settled. Sources: **Brainstorm agentic OS app**,
June 21; **Plan Ariadne roadmap**, July 7, Q7.

## Historically adopted decisions and preferences

These items have actual user assent in the longer **Plan Ariadne roadmap**
thread. They describe the historical model. Some need adaptation to the current
external-assistant boundary rather than literal implementation.

| Topic | Evidence of assent | Historical meaning and current relevance |
|---|---|---|
| Primary user | Q2, July 2: yes | Solo Builder managing code and non-code work; personal use precedes team administration. |
| Product framing | Q1, July 2: yes; Q3: chose Project Operations | Projects hold durable context and progress. Project-centered AI operating system was the old framing, now revised by the current knowledge/data direction. |
| Workstreams | Q4, July 6: yes | Workstreams group conversations and related effort. This does not now require Ariadne-owned chat sessions; whether Workstreams still deserve a visible feature remains a design choice. |
| Curated knowledge and scoped context | Q5, July 7: accepted separate Context Pack | Project Brain was distinguished from raw chat history; Context Packs provide a focused briefing. The useful idea is durable context and scoped retrieval. |
| Evidence status | Q6, July 7: yes | Observed, Candidate, and Pinned distinguish raw evidence, suggestions, and approved knowledge. Do not silently turn generated interpretation into a user decision. |
| Local-first and hosted possibility | Q7, July 7: explicit refinement | Keep local ownership while leaving hosting possible. No cloud implementation or synchronization choice follows automatically. |
| Hybrid storage | Q8, July 7: yes to hybrid | Human-readable portable project-control data plus application databases/indexes; not proof that every database record must be a cache. |
| Cross-project lookup | Q9, July 7: yes | Project Registry helps locate topics, decisions, artifacts, and work across projects. Current external tools can query this through Ariadne's API/MCP. |
| Query versus mutation | Q10, July 8: agreed | Historical Global Chat could query and route, without silent broad mutation. The current product moves that conversation out of Ariadne. |
| Guided project creation | Q11, July 8: yes | Project Intake produces a Project Blueprint. The durable need is help turning an idea into a useful project; that assistance can now occur in Codex/Claude. |
| User-created patterns | Q12–13, July 8: yes, with explicit user extension | Playbooks are flexible and user-editable; agents may help create them. Playbooks suggest structure instead of forcing a fixed project-type enum. |
| Work represented through views | Q14 revised, July 8: agreed | Open Loops plus Work Views, with Task Graph kept as a deeper dependency model. The user specifically wanted one project to use Kanban and another something different, without visible complexity. |
| Agent versus execution | Q15, July 9: agreed | Reusable agent configuration differs from a particular run. This was adopted for the old embedded execution product and is no longer a reason to build an Ariadne runtime. |
| Home concept | Q17, July 9: yes | Command Center is a global orientation view; Home may be its navigation label. |
| Compact attention list | Q18 revised, July 9: agreed | Focus Queue should stay small, with Open/Snooze inline and deeper actions in details/overflow. User objected to information and control bloat. |
| Navigation | Q19, July 9: agreed with all recommendations | Resizable/collapsible sidebar; labels when expanded, icons/tooltips when collapsed; independent project scrolling; project icons or colored initials; pinned/reordered projects; stable app navigation. |

The sidebar discussion contains a useful correction: the user initially floated
reordering every navigation item, then accepted the assistant's stable app shell
with a customizable project section. Unlimited navigation reordering is not the
final accepted preference. Source: **Plan Ariadne roadmap**, July 9, Q19.

The user repeatedly requests a cohesive long-range idea rather than reducing the
conversation to a small prototype. That is a planning preference, not a command
to implement every brainstormed feature. They also repeatedly ask to retain
unfinished ideas and suggestions alongside decisions, which explains why the
documentation contains many candidates. Sources: **Improve fresh agent prompt**,
July 1; both **Plan Ariadne roadmap** threads, July 2; **Review planning handoff**,
July 9.

## Unfinished discussions that must remain unfinished

1. **Capability Grants were explicitly parked.** The assistant proposed Read,
   Suggest, Draft, Apply, Execute, and Publish levels. The user asked to postpone
   this complex subject and explore other product ideas. The detailed permission
   taxonomy was never accepted. Source: **Plan Ariadne roadmap**, July 9, Q16.
2. **Exactly four default Command Center modules were not approved.** Compact
   search, Focus Queue, Project Pulse, and Recent Activity were the assistant's
   Q20 recommendation. The user instead requested a handoff for another model.
   General interest in these ideas does not establish an exact module count or
   final layout. Source: **Plan Ariadne roadmap**, July 9, Q20.
3. **Mandatory Git was a thought, not a decision.** The user said projects would
   probably be version controlled and was considering making this mandatory,
   with Git first and Perforce possibly later. They were unsure where the brain,
   wiki, progress, and metadata should live. Source: **Review planning handoff**,
   July 9.
4. **Exactly one Project Control Repository was an unanswered recommendation.**
   The assistant proposed one Git repository for portable control data and zero
   or more independent Content Sources, with operational history in a durable
   database. There is no subsequent user answer. Likewise, the prior layered
   authority proposal prompted further discussion rather than acceptance.
   Source: **Review planning handoff**, final Q3.
5. **The dominant product thesis was not settled in July.** The final thread
   offered project continuity, unified personal context, safe cross-domain
   agency, or a combination dominated by project continuity. The assistant
   recommended that combination and explicitly marked it Open. The user had
   also said nothing was set in stone. The September direction is the new
   answer to the product boundary, not an approval that can be inferred from
   the July silence. Source: **Explore Ariadne product direction**, July 14.
6. **History/snapshots versus a first-class Git UI remained unanswered.** The
   June assistant recommended history/snapshots with advanced Git controls;
   the thread ended there. Source: **Brainstorm agentic OS app**, June 21, Q4.

## The experiments and source repositories

**Assess merger feasibility** explored Hermes, OmniRoute, Omnigent, and memory
systems. The assistant suggested Omnigent plus OmniRoute and Graphiti, optionally
Mem0, and named many other libraries as possibilities. The user showed interest
and asked why Hermes was not preferred; they did not approve that entire
dependency stack. Graphiti, Mem0, LangGraph, LlamaIndex, and similar names remain
historical suggestions.

The June 30 implementation prompt did explicitly request combining OmniRoute,
Omnigent, and Archon ideas, with folder-based projects and per-project chats.
Its final assistant report described a working scaffold but acknowledged an
in-memory store, mock/local provider, and compression that was only planning
metadata. That report is historical evidence, not a fresh verification of a
usable application. Source: **Build cohesive AI app**.

On July 1 the user clarified that references could be copied and adapted but
not moved; the result should feel like a new cohesive Ariadne product. They
approved durable human/machine ledgers and wanted work-done, an evolving backlog,
decisions, tests, and commits preserved across context compaction. The subsequent
**Build Ariadne from refs** thread reported 14 autonomous slices, progressing
from a static shell through project/chat storage, provider calls, routing,
artifact capture, and project/Git context. Its last reply still named a next
slice; the conversation is not evidence of the envisioned feature-complete app.

Most decisively, the user later said to disregard the entire
`feature/experiment` branch. It was an experiment, not a migration baseline or
canonical domain model. The September work should not inherit its folder/chat
ownership or runtime architecture merely because code exists. Source:
**Review planning handoff**, July 9, first user answer.

## What the linked ChatGPT research actually decided

**Open Source PM Tools** progresses through six distinct requests:

1. A broad open-source PM comparison, including AI and non-AI tools. The answer
   lists 35 main tools and additional source-available near-misses.
2. A broader personal app, where PM is only one part alongside email, RSS,
   knowledge, and a personal JARVIS. The assistant recommends Frappe with
   selected ERPNext ideas and BlockSuite.
3. A user preference for a TypeScript-focused foundation. The assistant revises
   toward Huly, with AFFiNE/BlockSuite and a custom TypeScript application as
   alternatives.
4. A request to investigate C#/.NET and possible web or Avalonia UI. The
   assistant revises again toward ASP.NET Core with a TypeScript frontend,
   optionally ABP and later Avalonia.
5. Concern that agent SDKs may only support TypeScript or Python. The assistant
   proposes adapters, MCP, and optional sidecars.
6. A direct correction that the user wants existing paid OpenAI/Anthropic
   subscriptions instead of ordinary metered API pricing. The assistant shifts
   to official authenticated agent runtimes and a local agent host.

The user adopted none of Frappe, Huly, ABP, ASP.NET Core, PostgreSQL, BlockSuite,
Avalonia, or a sidecar architecture merely by asking these questions. Repeated
assistant recommendation changes reflect changing comparison criteria, not a
series of final user stack choices. The July 13 consolidation explicitly kept
these as hypotheses, and the July 14 starting prompt reopened the foundation
question. Sources: **Open Source PM Tools**; **Consolidate PM tools docs**;
**Explore Ariadne product direction**.

One idea in the research survives the current change especially well: external
assistants can read and change application data through typed application tools
and MCP. This was among the assistant's alternatives even when it ultimately
recommended embedded runtime hosting. The useful boundary can be retained
without inheriting agent lifecycle, provider login, model routing, or chat UI.
This is an analysis of the source, not a separately adopted implementation plan.

## Implications for the September direction

The current user clarification takes precedence: Ariadne is a desktop app using
web technology for data, knowledge, and visualization. Conversations and
reasoning stay in Codex/Claude; those external tools read and edit through
API/MCP, and the results appear in Ariadne. The user further clarified that
everything should be linkable like a large wiki: notes, pictures, videos, and
other content connect across the application. This materially changes the old
center of gravity.

The most defensible continuity with the history is:

- Rich notes and durable knowledge, with sources and decisions distinguishable.
- Projects that can represent code or non-code work, with flexible board/list
  presentations and cross-project orientation.
- Knowledge and media beyond individual projects; photos and documents were
  present from the first brainstorm, with video a possible extension.
- Search and links across relevant material, including existing Life Atlas
  catalog data, rather than forcing the whole catalog into Markdown.
- A compact and adaptable desktop interface instead of an overwhelming
  dashboard.
- Data ownership and recovery that remain useful when a particular assistant
  or its conversation context changes.

Historical concepts to reconsider, rather than silently carry forward, are
Workstreams as mandatory hierarchy, elaborate Open Loop subtypes, Playbook
Studio as a dedicated module, named Context Pack artifacts, automated Focus
Queue ranking, and project-control repositories for every project. Their
underlying needs may survive with simpler interfaces.

Embedded chats, provider routing, local agent hosts, harness editing, agent
approvals UI, and autonomous runtime management belong to the old proposal.
The current integration question is how external assistants reliably find,
read, edit, and link Ariadne records and artifacts. Storage authority,
attachment ownership, record identities, and the relationship between general
knowledge and projects remain useful next design subjects. The historical
record cannot supply answers the user never gave.
