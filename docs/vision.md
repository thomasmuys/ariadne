# Vision

Ariadne is the one app Thomas uses for nearly everything: building games and other products, keeping a knowledge base, and later browsing, mail and calendar. AI from any provider is built into every part of it, running on the user's own subscriptions.

## Capabilities

| Area                    | What it means                                                                                        |
| ----------------------- | ---------------------------------------------------------------------------------------------------- |
| Projects                | Games, software and products, each with docs, tasks, agent runs and linked folders anywhere on disk  |
| Knowledge base and docs | Notion and Confluence-style pages: rich editor, images, video, link cards and live web pages         |
| Tasks                   | Jira and ClickUp-style issues, boards, lists and calendars, linked to pages and agent runs           |
| AI everywhere           | Claude, ChatGPT, Gemini and local models on the user's own subscriptions, with full workspace access |
| Agents                  | Claude Code, Codex, Gemini and other harnesses running on projects, as T3 Code does                  |
| Self-improving          | Ariadne's own repo is a project; agents improve it and updates install without stopping their work   |
| Multi-device            | Phone and other machines reach the same workspace, with offline sync later                           |
| Browser                 | Real tabs and profiles that people and agents both use; possibly the primary browser                 |
| Mail and calendar       | Accounts in one place, with AI triage and drafting                                                   |
| Performance             | No slowdowns, even with large game projects                                                          |

## Principles

- **One object model.** Pages, tasks, agent runs and chats are items in one store, linkable everywhere. Boards, lists and docs are views over those items.
- **Subscriptions, never API keys.** Ariadne reaches each AI company through its own signed-in tool on this computer (Claude Code, Codex, Gemini CLI, Antigravity CLI, Copilot CLI), on the plan the user already pays for, or through a model server on the computer. It never asks for, stores or uses an API key, and refuses to go on when a tool would use one.
- **AI is a user of the same model.** Agents create tasks, write pages and link their runs through the same API and MCP tools a person uses.
- **Local-first.** Data lives on Thomas's machines. Cloud services are optional integrations.
- **Fast by design.** Heavy work happens in the host, never in the UI.

## Inspiration

| Source                    | Take                                                                                                        |
| ------------------------- | ----------------------------------------------------------------------------------------------------------- |
| T3 Code                   | Host and client split, launcher updates with rollback, provider adapters, built-in browser, phone approvals |
| Claude desktop app        | Projects with knowledge, artifacts, MCP connectors, tasks on local files and apps                           |
| ChatGPT and Codex desktop | Memory, background agent task queue with review, voice                                                      |
| Notion                    | Block editor, nested pages, databases with many views, backlinks, templates                                 |
| Confluence                | Spaces, page tree, history and inline comments                                                              |
| Jira                      | Issue keys, epics, statuses, sprints, links from commits to issues                                          |
| ClickUp                   | Custom fields, many views of one list, time tracking                                                        |

## Roadmap

The big features Ariadne is working towards now, next and later are epics on the [roadmap](roadmap.md), each split into small issues that ship on their own.

## Milestone 1: daily driver

A notes app used every day for game-design notes, built on the final architecture.

1. Host skeleton: SQLite, migrations, typed WebSocket RPC, health check.
2. Desktop shell that connects to the host, starts it if needed and survives a host restart.
3. Page tree and Tiptap editor, pages saved as Yjs in SQLite.
4. Images, YouTube embeds, link cards and full-text search with a command palette.
5. AI side panel with a provider and model picker that reads and edits the open page.
6. MCP server so Claude Code and Codex can search, read and write pages.

The earlier ideation catalogue and the five design studies are kept in [ideation/2026-09-11](ideation/2026-09-11/README.md); the [visual baseline](design/VISUAL-BASELINE.md) summarises them.
