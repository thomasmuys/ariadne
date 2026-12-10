# Ariadne user guide

The source of the guide published at <https://thomasmuys.github.io/ariadne/>. It is a [VitePress](https://vitepress.dev/) site: one Markdown file per page, the sidebar in `.vitepress/sidebar.ts` and screenshots in `public/shots/`. The desktop app ships the same pages as **Help** (Settings > Help, F1), built from this folder with each build: keep to plain Markdown (headings, lists, tables, code, links and `/shots/` images), since Help shows anything else as text and refuses links that are not guide pages or `https:` addresses, and links to headings a page doesn't have.

- `pnpm --filter @ariadne/guide dev` serves it with live reload.
- `pnpm guide:build` builds it into `.vitepress/dist/` and fails on a link to a missing page or heading. `pnpm check` runs it.
- `.github/workflows/guide.yml` publishes it on every merge to `main` that changes it.

Keep it current: a pull request that changes what a user sees or can set updates the matching page here (see "The user guide stays current" in `AGENTS.md`).
