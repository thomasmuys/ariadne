# Vite renderer toolchain

Issue [#4](https://github.com/thomasmuys/ariadne/issues/4), catalogue **189**. The renderer can now run in development and build into relocatable local assets. The renderer now mounts [React (#5)](REACT.md); desktop loading is provided by [Electron (#6)](ELECTRON.md); installation and packaged smoke tests remain #10/#12.

## Reproduce

Use Node **24.19.0** and npm **12.0.2** from the existing pins, then run from the repository root:

```text
npm ci --ignore-scripts
npm run dev
```

Open `http://127.0.0.1:5173/`. Stop with Ctrl+C. Vite transforms the renderer TypeScript and styles and supplies its development reload client. The fixed loopback listener fails if its port is occupied instead of silently selecting a different URL. No backend, account, remote font, CDN, or application service is required.

```text
npm run build
npm run preview
```

`build` first runs every existing strict TypeScript project check, then bundles `src/renderer/index.html` into **`dist/renderer/index.html`** and its sibling `assets/` directory. TypeScript errors fail the command before bundling; Vite transpilation alone is not a type check. `preview` serves the existing build at `http://127.0.0.1:4173/` for local inspection; it does not build and is not a production server. A collision on that port also fails. `npm run quality` includes the production build and all previous quality checks. CI runs the same build as a mandatory step in each existing Linux and Windows quality job.

## Local asset contract

The renderer root is resolved from `vite.config.ts`, not from an installation path. `base: './'` makes generated HTML, CSS and JavaScript asset URLs relative. Package the complete `dist/renderer` tree together and resolve the entry document from the desktop application's resources directory. Keep the asset directory beside that document when moving or installing the app. No absolute `/assets/` origin or hosted backend is needed.

The build empties only `dist/renderer`, which owns reproducible renderer output. Future service, preload and desktop outputs must use separate directories. Do not place user content or managed originals in `dist`. Generated output is ignored by Git, formatting and linting; all authored renderer TypeScript remains covered by the existing source checks and coverage discovery. `publicDir: false` prevents an implicit unprocessed copy directory; import static resources or use relative HTML/CSS references so Vite tracks them. Dynamic resource paths must remain relative to their owner (for example `new URL('./asset.svg', import.meta.url)`), not hard-coded to a web origin.

This config does not choose Electron security settings or a custom protocol. An ordinary browser may restrict ES modules opened through `file:`; the desktop shell must load packaged assets through its supported local loading mechanism and verify its actual runtime. Filesystem URL resolution here proves the emitted path contract, not a launched or installed Electron package. React, Electron, Forge and desktop smoke testing retain their assigned issue gates. Service/shared-contract source boundaries and compiler environments are unchanged.

## Verification and supported version

`tests/renderer-toolchain.test.ts` runs real Vite commands. It checks two builds produce identical asset bytes/names, obsolete output is removed, and actual renderer HTML resolves all generated script/style files after copying to an installation-like path containing spaces and Unicode. A separate fixture built with the same config exercises a non-inlined HTML image, CSS `url()`, JavaScript `new URL`, and dynamic-import chunk, resolving each from its owning emitted file without an HTTP origin. It also starts a real Vite server, retrieves the HTML/transformed entry/style, and verifies an occupied port fails. Each CLI build runs in a separate process, as the documented commands do. Asset reproducibility uses native buffer equality for every complete asset, with separate filename checks; generic object comparison of large bundles added several seconds under local coverage. The existing test and subprocess deadlines remain unchanged. The `test:coverage` command uses one Vitest worker so concurrent test files do not contend with these real production builds; all tests and coverage thresholds still run. These tests join the existing `test:coverage` gate; they establish toolchain behavior, not an application coverage baseline or future packaged-runtime evidence.

The existing exact **Vite 7.3.6** and **Vitest 4.1.11** pins and committed lockfile are retained. Checked 14 September 2026: the [official release policy](https://vite.dev/releases) lists Vite 7.3 as receiving important fixes and security patches. Its [versioned build documentation](https://github.com/vitejs/vite/blob/v7.3.6/docs/guide/build.md) documents relative bases and asset rewriting. The [server](https://vite.dev/config/server-options) and [preview](https://vite.dev/config/preview-options) references describe loopback/port configuration. A clean `npm ci --ignore-scripts` on Node 24.19.0/npm 12.0.2 installs this unchanged lockfile and runs the build without dependency lifecycle scripts. No upgrade to the newer Vite major is necessary for this scope.

The complete `build` command now also emits the sibling desktop and preload bundles described in [ELECTRON.md](ELECTRON.md). There are no user-data, schema, shared operation contract, managed resource, or migration changes in the renderer build contract. Future UI work replaces the bootstrap view in the renderer package; future packaging consumes the output contract above. Build scripts, workflow, test and tool configuration are controls subject to independent review and the coordinator's exact-candidate decision under the accepted integration policy.
