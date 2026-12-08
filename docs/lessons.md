# Lessons

What we learned from reviews, CI failures and reverts. Read this before starting work; promote anything that keeps coming up to `AGENTS.md`.

## Environment

- The repo needs Node 24 (`engines` and `.node-version`); pnpm refuses to install on older Node. If the machine has an older default, use a local Node 24 binary on `PATH` rather than bypassing `engines`.
- `better-sqlite3` ships prebuilt binaries for Linux, macOS and Windows, so no native build step is needed for Node. Electron will need its own rebuild.
