# Ariadne

A personal, local desktop knowledge and project workspace. This repository currently contains the approved project plan, the B01 quality foundation, TypeScript source boundaries, and an isolated Electron desktop shell with React stable item routes and recovery; product implementation follows the [execution order](docs/ideation/2026-09-14/EXECUTION-ORDER.md).

Use the [documentation index](docs/README.md) for architecture, quality, roadmap and development-process guidance.

The [provisional visual baseline](docs/design/VISUAL-BASELINE.md) combines the five existing studies and defines initial routes, states, and keyboard/focus behavior for implementation.

Use Node 24.19.0 and npm 12.0.2, then run `npm ci --ignore-scripts` and `npm run quality`. Run `npm run dev` for the renderer or `npm run build` for local production assets. For the Windows shell, run `npm run desktop:install`, `npm run build`, then `npm run desktop`; see [desktop security and commands](docs/architecture/ELECTRON.md). See [React behavior and recovery](docs/architecture/REACT.md), [Vite commands and local asset contract](docs/architecture/VITE.md), [TypeScript environments and commands](docs/architecture/TYPESCRIPT.md), [quality commands and policy](docs/quality/QUALITY.md) and [verification evidence](docs/quality/EVIDENCE.md). CI success is not independent review or merge authorization.

Earlier brainstorm notes and the September 10 handover are preserved in the [historical archive](docs/ideation/2026-09-14-brainstorm-archive/README.md). They are background evidence; current work follows the root agent instructions, architecture foundation, and execution order.
