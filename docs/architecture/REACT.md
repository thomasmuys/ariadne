# React renderer foundation

Issue [#5](https://github.com/thomasmuys/ariadne/issues/5), catalogue **188**. React mounts a minimal read-only workspace with stable item links, loading, unavailable-item and recoverable error states. This is a renderer enabler; real content operations, editing, desktop loading and packaging retain their later issue gates.

Issue #8 adds a separate [session-only editor sample](EDITOR.md) at
`#/items/editor-proof`. The two original read-only samples remain unchanged.
The editor stays mounted across local navigation and guards reload/close with
unsaved work; durable writes and crash recovery still require their later gates.

## Run and exercise

Use Node **24.19.0**, npm **12.0.2**, `npm ci --ignore-scripts`, then `npm run dev`. Open `http://127.0.0.1:5173/`. Production uses the existing `npm run build` and `npm run preview` commands and relative `dist/renderer` assets described in [VITE.md](VITE.md).

- Workspace links to two clearly labeled synthetic examples. **A place to begin** opens `#/items/sample-01`.
- **Open recovery example** opens `#/items/sample-02`, shows loading, then deliberately fails its first completed read in this app session. **Retry** loads the same identity. Reloading resets this disposable demonstration.
- Unknown IDs and malformed fragments show **Item unavailable** and a Workspace link. Refresh/deep links and browser Back/Forward keep the entry document unchanged.
- Tab/Enter activate ordinary links and Retry. Loaded and failed pages focus their heading. Returning to Workspace restores the invoking link using the target recorded on that browser history entry; direct entry without a recorded target falls back to the heading. **Skip to content** focuses main without changing the route.

## ADR: local fragment navigation and a read-only renderer port

**Context.** The accepted desktop asset contract uses relative local files; there is no HTTP application server, persistent item module or validated IPC adapter yet. A renamed title must not change identity. The visual baseline specifies `/items/:itemId` for all future item types.

**Decision.** Use React **19.3.0** and React DOM **19.3.0**, exact locked dependencies, `createRoot`, development `StrictMode`, and the automatic JSX transform in the renderer/root TypeScript configurations. Preserve narrower service/contracts configurations. Two route shapes need only a small hash parser and `useSyncExternalStore` subscription, with percent-encoded opaque IDs. Titles never enter route construction. Empty hash and `#/` mean Workspace; malformed/unknown route shapes fail to an unavailable view. This fragment is internal navigation, not an external API or authorization token.

Components request `ItemReader.readItem(id, signal)`, an intentionally renderer-local read view contract. `createSampleReader` is a disposable fixture adapter supplied at the composition entrypoint. It has no write methods, durable state, storage access, application/domain rules, external requests or personal data. Replace it with the validated desktop adapter when real operations arrive; do not promote these fixtures to production records. Permission-sensitive reads must be authorized by the operation before returning a view.

Reusable loading and recovery components cover asynchronous reads; a React error boundary contains render/lifecycle failures and remounts its child subtree on Retry. Read orchestration catches synchronous adapter throws and rejected promises explicitly because React error boundaries do not catch asynchronous work. Abort prevents unnecessary calls and late responses cannot replace a newer route even when an adapter ignores cancellation. Error text does not expose exception details. Route changes reset the boundary. There are no editable drafts for this slice; future editing must add the unsaved-navigation protection required by the foundation before introducing writes.

**Alternatives.** A server pathname router would require a desktop protocol/fallback decision early. A general routing package adds unnecessary surface for two shapes. Server rendering and server components have no requirement here. Vite's existing JSX handling is sufficient; a Fast Refresh plugin remains optional and ordinary Vite reload works today.

**Consequences and migration.** Keep the fragment/document relationship when packaging local assets. Future routing can replace the parser behind this URL contract. Changing it after navigation is persisted requires translating existing saved routes; no application navigation store exists now. The renderer records a versioned return-focus target in each browser history entry, preserving other entry metadata. Browser reload/session restoration may retain it; invalid targets fall back safely. No user-data schema, public shared operation contract, managed resource reference or migration changes occur. Life Atlas is untouched. Sample removal later removes only synthetic renderer fixtures and their tests. The minimal header uses the baseline palette and readable writing column; full sidebar/primitives/tokens belong to #6/#7.

## Verification

`tests/renderer-app.test.ts` mounts real React roots in jsdom and exercises loading, stable IDs, malformed/missing routes, keyboard-target focus, read rejection/retry, synchronous failures, late cancelled responses, render exceptions and return focus. Existing Vite tests still build real assets twice, relocate them, resolve CSS/JS/dynamic resources locally and exercise the dev server/port collision. The HTML test now verifies the React mount instead of static heading markup. The dev test uses a fresh dependency cache and waits for Vite request discovery to become idle before overlapping server shutdown; this exercises cold React dependency startup without leaving optimizer cancellation pending. Its port-collision assertions and 20-second timeout remain intact. All authored TS/TSX remains in coverage; jsdom is an exact dev dependency, not a browser-runtime dependency. Numerical application thresholds remain scheduled for #11/#13.

Observed in the actual in-app Chromium browser on 15 September 2026: Workspace, keyboard Tab/Enter navigation, visible loading, focused item/error headings, Retry to the same stable URL, Back restoring the invoking link, Forward reopening the item, missing-ID fallback, and Skip to content preserving the fragment. At 320 CSS pixels, document width was 320 with all content and controls reachable. Screenshots and accessibility snapshots are retained with the issue-task evidence, outside Git. These checks do not attest screen-reader speech, a packaged Electron runtime or persistence.

## Primary version references

Checked 14–15 September 2026: the [official React versions page](https://react.dev/versions) identifies **19.3** as current (19.3.0 released 9 September), and the official npm registry reports **19.3.0** for React/React DOM and their current type packages. The [client root reference](https://react.dev/reference/react-dom/client/createRoot), [error boundary guidance](https://react.dev/reference/react/Component#catching-rendering-errors-with-an-error-boundary), and [external store reference](https://react.dev/reference/react/useSyncExternalStore) describe the APIs used here. These are client components only. Existing supported Vite **7.3.6**, Vitest **4.1.11** and TypeScript **5.9.3** pins remain unchanged.
