# Electron desktop shell

Issue [#6](https://github.com/thomasmuys/ariadne/issues/6), catalogue **186**. The Windows shell loads the existing read-only React workspace and recovery examples through a restricted local application origin. This is an unpackaged runtime feasibility slice; Forge, installation, native persistence, real content operations, independent web panels, and full navigation primitives retain their assigned issues.

## Reproduce

Use the repository's Node **24.19.0** and npm **12.0.2** pins:

```text
npm ci --ignore-scripts
npm run desktop:install
npm run build
npm run desktop
```

`desktop:install` explicitly runs only the pinned Electron package's `install.js`. It downloads the platform binary and verifies the shipped checksums; the initial install still disables all dependency lifecycle scripts. Do not use a blanket rebuild or enable every package's scripts. The Electron distribution is a development dependency, not an installer. CI quality compilation needs its types but does not download or launch the binary.

`build` checks every strict compiler environment, builds the renderer, then emits `dist/desktop/main.cjs`, a single sandbox-compatible `dist/preload/index.cjs`, and `dist/service/worker.cjs`. `build:desktop` rebuilds these three bundles; it does not substitute for the checked complete build. `desktop` launches the existing build. Keep all four `dist` subdirectories together when relocating. See [background service](BACKGROUND-SERVICE.md) for the worker lifecycle. No development HTTP listener, remote fonts, backend, personal workspace, or Vite server is required. Browser-only `dev` and `preview` remain available and receive no desktop bridge.

On Windows, after the binary install and full build:

```text
npm run test:desktop
```

The separate runtime harness launches the production entry with a loopback Node inspector for test control, then terminates its own process and children. Normal startup has no inspector flag or testing bridge. Runtime evidence and screenshots are separate from unit coverage. See [desktop evidence](../quality/ELECTRON-EVIDENCE.md) for observed results and limitations. This command is not an installer or the future packaged Windows persistence smoke gate.

## ADR: application origin and least-capability transport

**Context.** The React entry already uses stable fragment routes and relative Vite assets. It needs an actual isolated desktop runtime without giving documents access to Node or creating a premature persistence or agent transport. Electron's current security guidance recommends a custom protocol rather than broad `file:` access.

**Decision.** Pin Electron **44.3.0**, the latest stable release verified on 15 September 2026. Its embedded Node **24.20.0** and Chromium **152.0.7977.78** differ from the host build-tool Node pin. Keep the existing Vite toolchain; bundle the desktop main and sandbox preload as CommonJS, leaving Electron/Node built-ins external. No extra Electron build framework is needed for these two small entrypoints.

The desktop composition root has its own `src/desktop` source boundary. It may consume the public service/contracts entrypoints and Electron/Node; renderer and service cannot import Electron or desktop internals. `src/preload` may consume only its own files, public contracts, and Electron. The renderer still has no Node globals or platform imports. Electron's unified type declarations reference DOM types even for main APIs, so desktop/preload have explicit DOM plus Node compiler libraries; service and contracts remain narrower. These compiler libraries provide declarations, not runtime DOM access or privileges.

The scheme `ariadne` is registered before readiness as standard, secure, and fetch-capable. CSP bypass and service workers remain disabled. The sole trusted document is `ariadne://app/index.html`, optionally followed by the existing fragment route. This is an internal origin, not an OS-registered protocol or external deep-link handler.

Load built `index.html` and supported direct `assets/` files into an immutable in-memory map before opening the window. Reject symlinks, directories within assets, unknown types, and missing entry files. A protocol request must match an exact known canonical URL and GET; renderer strings never become filesystem paths. The handler sets MIME types, `nosniff`, no-store, and response CSP. CSP allows only local script/style/image/font assets, and denies connections, frames, objects, base URLs and forms. Remote resources and unknown local paths are additionally denied by the session request handler.

The window explicitly enables context isolation, Chromium sandboxing and web security, and disables Node integration in pages/workers/subframes, webviews, insecure content and navigation on drag/drop. The application session is in memory, cache disabled, with default-deny request/check/device permissions and download handling. Electron may maintain runtime diagnostics outside that session; this does not establish a durable content store. No existing Life Atlas data is opened or migrated.

The only public bridge is `window.ariadne.getShellInfo()`, returning `{ apiVersion: 1, platform: 'desktop' }`. Preload and main reject nonzero argument counts; preload validates the returned object and exposes no raw IPC/events. Main validates the exact owning webContents, its current main-frame object, and exact trusted entry document for every request. A subframe, foreign document or another window cannot obtain metadata through that handler. Metadata contains no content, credentials, runtime versions, filesystem paths or environment values. Real application operations must add their own bounded versioned contracts and shared authorization/revision/transaction rules later.

**Navigation and external opening.** Fragment routes, browser history and app-directed entry loading work. All renderer-initiated document/frame navigation, redirects, new windows, webviews, permissions and downloads are denied. `https:`, `http:`, `file:`, `mailto:` and other external protocols do not open another app. There is no `shell.openExternal` call or external-open bridge. Future source-link functionality must add a separately reviewed explicit user action and scheme/URL validation; untrusted panels must use separate sessions with no application preload or data access.

**Recovery.** Missing/unreadable application assets show a native Retry/Close startup dialog. Renderer termination, entry-load failure and preload failure show a native Retry/Close dialog; Retry opens the known workspace document, and Close exits. There is no database reset or content mutation. The accepted React loading/unavailable/error behavior and keyboard focus continue inside the window. This slice has no editable drafts; adding edits requires the foundation's unsaved-close protections before writes ship.

**Alternatives.** Broad `file:` routing makes filesystem containment harder. Loading a dev HTTP server in the production window would enlarge origin/network trust. A general-purpose IPC dispatcher or filesystem bridge grants capabilities absent from this issue. Embedded remote panels would require an additional trust boundary without an implemented product need. These alternatives are deferred rather than left as configurable security switches.

**Consequences and migration.** No personal data, persistence schema, resource originals, domain rules or application Git history semantics change. The new neutral bootstrap contract is versioned. Future packaging consumes the three sibling output directories and must exercise a real installed artifact (#10/#12/#13); the current observations cannot certify that gate. Future resources need a separate authorized operation and retention-aware resource resolver, never extension of the application asset map to arbitrary user paths. Existing sample content remains disposable renderer data. Layout/navigation primitives and design-token refinement remain #7.

## Primary references

Issue #8 adds the session-only editor's unsaved-close protection. When its
`beforeunload` guard blocks unloading for a draft, composition or recoverable copy,
the owning window handles Electron's `will-prevent-unload` with a synchronous
native confirmation. **Keep editing** is both the default and cancel choice;
only explicit **Discard session** overrides that pending unload. The renderer
does not gain a quit/force-close IPC capability. This covers normal close and
reload; it does not promise recovery after process termination or a crash.
See the [Electron event contract](https://www.electronjs.org/docs/latest/api/web-contents#event-will-prevent-unload)
and [editor decision](EDITOR.md).

Issue #9 adds a separate [native SQLite feasibility command](NATIVE-SQLITE.md), `npm run test:native`, which packages this shell as an unpacked Windows distribution and invokes fixed local probe phases. The renderer and preload bridge remain unchanged. The main entry recognizes only the explicit local probe arguments; ordinary startup opens the shell. Its disposable migration evidence does not adopt a final domain schema or certify Forge/ASAR/installer behavior.

Verified 15 September 2026: [44.3.0 release and bundled engines](https://releases.electronjs.org/release/v44.3.0), [supported release policy](https://www.electronjs.org/docs/latest/tutorial/electron-timelines), [security checklist](https://www.electronjs.org/docs/latest/tutorial/security), [sandbox behavior](https://www.electronjs.org/docs/latest/tutorial/sandbox), [sandbox preload/ESM limitations](https://www.electronjs.org/docs/latest/tutorial/esm), [protocol/session registration](https://www.electronjs.org/docs/latest/api/protocol), [permissions and sessions](https://www.electronjs.org/docs/latest/api/session), [web preferences](https://www.electronjs.org/docs/latest/api/structures/web-preferences), and [webContents navigation](https://www.electronjs.org/docs/latest/api/web-contents). In particular, navigation tests must originate in the renderer: main-process `loadURL` does not exercise renderer navigation events.

## Windows installation

Ordinary startup now initializes the fixed per-user layout before Electron readiness; see [personal data location](PERSONAL-DATA.md). Explicit test profiles must be absolute and outside application directories. Startup failure preserves existing content and offers an explanatory native error before exiting.

Issue #10 adds the Forge/Squirrel distribution of this same shell. See [Windows installer](WINDOWS-INSTALLER.md) for locked packaging, ASAR native unpacking, lifecycle callbacks, real installation/replacement evidence and unsigned limitations.
