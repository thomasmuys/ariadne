# Native SQLite feasibility evidence

Issue **#9**, catalogue **197**, observed on Windows x64 on 15 September 2026. See [design, limits and reproduction](../architecture/NATIVE-SQLITE.md).

## Native runtime observations

| Runtime                          | Node    | Module ABI | Node-API | SQLite from better-sqlite3 |
| -------------------------------- | ------- | ---------- | -------- | -------------------------- |
| Host tooling                     | 24.19.0 | 137        | 10       | 3.53.4                     |
| Development Electron 44.3.0      | 24.20.0 | 149        | 10       | 3.53.4                     |
| Packaged Windows Electron 44.3.0 | 24.20.0 | 149        | 10       | 3.53.4                     |

All three loaded better-sqlite3 **13.0.3**'s shipped `prebuilds/win32-x64.node`, SHA-256 `e21e5efd71fba66578e95b62554d9028064a80dafd7221bf8a8ef155de8d240a`. npm **12.0.2** installed the exact lockfile with `--ignore-scripts`. The native library required no lifecycle invocation or rebuild. The platform prebuild is supplied by the locked npm archive; its source/shipped byte hashes and observed loaded path are retained in the run manifests. This is observed compatibility for these exact versions and platform, not a promise for every future Electron or Node release.

The complete harness launches five fresh processes per Electron mode. Observed schema/journal sequence: **v1/1 → v1/1 → failed upgrade retaining v1/1 → recovered v2/3 → reopened v2/3**. The failed migration reached a real changed row and a pending journal insertion before the intentional SQL error; all schema, row and journal changes rolled back. Every phase reported `integrity_check = ok` and the original row identity/payload. The v1 copy, failed-migration snapshot and recovered database are preserved separately.

The Windows artifact is a real unpacked Electron distribution with `resources/app/package.json` and `AriadneNativeProof.exe`. `app.isPackaged` was true, `app.getAppPath()` matched that artifact, and the native loader cache pointed to its shipped `resources/app/node_modules/better-sqlite3/prebuilds/win32-x64.node`. The process ran from an unrelated working directory containing spaces and a non-ASCII character, with module override environment variables removed. No worktree dependency path was used by the packaged native module.

## Failed feasibility and development experiments

- Direct imports of Drizzle **0.45.2** declarations fail the unchanged strict compiler. The retained raw diagnostic log includes unavailable optional driver declarations, invalid inherited generic constraints and exact optional-property violations. The selected bounded runtime adapter validates unknown outputs; full Drizzle schema/query type inference remains **unproven and unadopted**.
- The first package-harness development run failed before launching Electron because copying a distribution into an exclusively created destination conflicted with `fs.cp`'s `errorOnExist` behavior. The corrected helper copies each distribution child and has an overwrite-preservation regression test. The failed run and its directory were retained. It was an initial incomplete harness experiment, not a passing runtime observation.
- An initial migration observation callback attempted a reentrant SQLite query. The driver rejected that busy connection. The final SQL passes the pending journal count into the callback, preserving proof of execution without a reentrant operation; the real database regression then passed.

## Evidence and validation

Durable operational evidence lives outside Git under `%LOCALAPPDATA%/AriadneDevelopment/controller/evidence/issue-9/`. Provisional records retain unsuccessful experiments; the exact candidate record supplies base/head/tree, source and lock hashes, contributors, process outputs, runtime result JSON, package manifests and the complete Windows artifact. These records are contributor evidence, not independent review or merge authorization.

Meaningful tests cover real native SQLite create/reopen/rollback/recovery, unknown/corrupted prior state, no overwrite, missing migration files, unexpected SQL errors, invalid Drizzle exports/results, restricted desktop arguments, package input selection, artifact preservation and owned process timeout cleanup. Negative import fixtures reject the database stack from renderer and preload. All added source/tooling participates in the existing coverage report; no application thresholds, exclusions or mandatory gate semantics are weakened.

Run the full unchanged `npm run quality` gate before publication. `npm run test:native` is the separate Windows feasibility command; it does not install a scheduler or replace the required CI matrix. Existing CI runs real SQLite tests using the package's Node-API binary after its script-disabled install. Full Forge/ASAR/installer/signing verification and the mandatory packaged CI integration remain their later assigned issues (#10/#12/#13). No crash/power-loss, final domain migrations, resource retention or personal-data recovery is certified by this fixture.
