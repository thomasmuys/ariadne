# Working on Ariadne

Ariadne is a personal, AI-powered workspace: projects, knowledge base, agents, and later browser, mail and calendar. See [docs/vision.md](docs/vision.md) for what it is and [DECISIONS.md](DECISIONS.md) for why it is built this way.

## Shape

A background **host** owns all data, AI calls and agent runs. Every screen is a **client** of the host over one typed API. Clients never touch the database directly.

| Path                 | What lives there                                                    |
| -------------------- | ------------------------------------------------------------------- |
| `apps/host`          | Host service: SQLite, Yjs pages, search, AI layer, agents, RPC, MCP |
| `apps/desktop`       | Electron client: windows, editor UI, browser tabs                   |
| `packages/contracts` | Zod schemas for everything that crosses the host/client boundary    |
| `packages/editor`    | Tiptap editor, extensions and Yjs helpers                           |
| `docs/`              | Vision, glossary, design baseline, MCP setup and design studies     |

## Commands

Node 24 and pnpm 10.

- `pnpm install`
- `pnpm check` runs typecheck, lint, format check and tests (the same as CI)
- `pnpm test` runs the Vitest suites
- `pnpm --filter @ariadne/desktop dev` builds and opens the desktop app, which starts a host if none is running
- `pnpm --filter @ariadne/desktop package` builds an installable app for the current OS into `apps/desktop/dist/`

## Conventions

- TypeScript, strict. Anything sent between host and client is defined in `packages/contracts` and validated with Zod at the boundary.
- Heavy work (indexing, embeddings, agents, sync) runs in the host, never in the renderer.
- Tests sit next to the code as `*.test.ts`.
- Pull requests that change what the app does include a `## Try it` section with short steps for Thomas. The Windows build's release notes quote it.
- Small pull requests, one task each. Branch names describe the work, for example `host/rpc-skeleton`.
- Record a choice that is hard to reverse as a short dated entry in `DECISIONS.md`.
- Read [docs/lessons.md](docs/lessons.md) before starting a task, and add to it when a review, CI failure or revert teaches something. Move a lesson here once it keeps coming up.
