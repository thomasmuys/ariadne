# Native SQLite feasibility

Issue [#9](https://github.com/thomasmuys/ariadne/issues/9), catalogue **197**. This slice exercises a disposable database through real Drizzle operations and better-sqlite3 in host Node, development Electron, and an unpacked Windows application. It introduces no content schema, personal workspace, renderer operation, installer, or migration of Life Atlas.

## Reproduce

Use Node **24.19.0**, npm **12.0.2**, and Windows x64:

```text
npm ci --ignore-scripts
npm run desktop:install
npm run quality
npm run test:native
```

`test:native` requires the checked build from `quality`. An optional single absolute directory after `--` selects a new evidence destination. The default is a fresh directory under the operating system temporary directory. An existing destination is rejected. The harness preserves every artifact, database and diagnostic; it does not delete a previous run. Run `npm run test:desktop` separately to exercise the existing interactive shell.

The initial install disables every dependency lifecycle script. The sole explicit lifecycle action, `desktop:install`, remains the pinned Electron binary installer. better-sqlite3 **13.0.3** ships its Node-API binaries inside the integrity-locked npm package, so the tested Windows x64 path requires no rebuild, compiler invocation, `electron-rebuild`, or second binary download. There is no claim that a rebuild was performed.

## ADR: runtime candidate and bounded type boundary

**Context.** The candidate must load a real native library in the accepted Electron shell and preserve database state across process exit and failed migrations. The repository checks dependency declarations with strict TypeScript, including `exactOptionalPropertyTypes`, without `skipLibCheck`.

**Decision.** Pin better-sqlite3 **13.0.3**, Drizzle ORM **0.45.2**, and development declarations `@types/better-sqlite3` **9.6.0**. Keep Electron **44.3.0** and existing compiler/runtime pins. The driver uses Node-API rather than the version-specific V8 module ABI used before better-sqlite3 13. The evidence records each runtime's Node, Electron, module ABI and Node-API versions plus the actual loaded `.node` path and SHA-256. Package execution must load the byte-identical artifact under its own `resources/app/node_modules`, from a working directory outside the checkout, with `NODE_PATH`, `NODE_OPTIONS`, and `ELECTRON_RUN_AS_NODE` removed.

Drizzle 0.45.2's public declarations fail the existing strict compiler: missing optional driver declarations, incompatible inherited generic members, and optional-property mismatches occur even when importing only its SQLite driver. Adding unused peers cannot repair those declaration defects. The external evidence preserves that unsuccessful direct-import experiment; no failed check was relabeled successful.

The feasibility adapter in `src/service/infrastructure/drizzle-runtime.ts` loads four pinned runtime entrypoints through `unknown`, validates callable methods, and validates every returned record before exposing the small local `ProbeRow` type. Its row and column names are deliberately fixture-specific. Real SQLite tests exercise the adapter, malformed runtime values and the failure path. All adapter code remains in strict checking, linting, boundary analysis and coverage.

**Limit.** This proves runtime migration/query feasibility. It does **not** prove or adopt Drizzle's inferred schema/query typing. The local fixture record type is not a substitute for that capability. A later domain-schema decision must either verify a compatible Drizzle declaration release with the unchanged strict checks, or deliberately select another typed persistence approach. Do not expand this adapter into a handwritten general ORM type system.

**Alternatives.** Disabling declaration checking would weaken an accepted gate. Installing unrelated database clients would add unused capabilities while leaving declaration defects. Adopting a prerelease solely to make the compiler green would trade a stable runtime for an unproven API and migration format. Replacing the requested database stack before testing its native runtime would leave the assigned feasibility question unanswered. The small validated runtime adapter provides bounded evidence while keeping the typing limitation explicit.

**Consequences and migration path.** No public product contract or durable user format is created. The only new service export is an internal disposable probe; desktop invokes it directly and exposes no IPC route. Future application operations must have their own ownership, validation, transactions and authorization. Replace or remove the fixture adapter when a separately reviewed persistence decision arrives. The synthetic fixture files and evidence databases are not supported user formats.

## Database sequence and recovery

Each environment launches five separate processes: create v1, reopen v1, attempt a broken upgrade, recover the same file, and reopen v2. Every phase closes its write handle and also inspects the retained file through a fresh read-only handle. All handles close in `finally` blocks.

The baseline migration creates one fixture table and inserts a deterministic row through Drizzle. Creation uses an exclusive file operation, rejects an existing database, and preserves a closed `prior-format-v1.sqlite` copy. Missing migration assets fail before database creation or modification. Reopen, failure and recovery require an existing file.

The failed upgrade executes a column addition and inserts its migration-journal row, then mutates the original row and reaches an observed SQLite callback before a deliberate missing-table statement fails. The probe accepts only that exact SQLite error and verifies the entire schema, row, schema version and migration journal match the pre-upgrade snapshot. An unrelated exception remains a failure. The harness also preserves `failed-migration.sqlite` before recovery.

Recovery applies the corrected additive migration to the same retained database. Its original identity and payload remain; the new column contains the migration value. A final separate process reopens v2, verifies three journal entries and runs `integrity_check`. This is evidence of transactional migration rollback and recovery, not crash/power-loss testing, WAL policy, concurrent application writes, backup UX or the final safe-upgrade system in #17.

## Windows artifact and security

`tooling/native-package.ts` implements Electron's documented manual distribution layout: copy the pinned Electron distribution, rename its executable to `AriadneNativeProof.exe`, and place the checked renderer, preload, main bundle, migrations and explicitly selected runtime dependencies under `resources/app`. Inputs are hashed and symbolic links are rejected. Package manifests record source and shipped bytes. The artifact uses ordinary unpacked files, including its native library; ASAR/unpacking configuration, Forge, signing and installers remain #10.

The same packaged main entry launches the normal shell without the probe flag. `--ariadne-native-probe` accepts only a fixed phase and an explicit absolute disposable directory. It is a local executable argument, has no inspector server, and has no renderer, preload or IPC entrypoint. No SQL string is accepted from a caller. The normal bridge remains `getShellInfo()`; the renderer receives no filesystem, SQL, database path or runtime metadata. The dependency guard rejects Drizzle and better-sqlite3 imports from both renderer and preload, with negative fixtures in gate verification.

Native probing exits before opening windows. The harness hides background processes, applies a 30-second limit per phase, captures stdout/stderr and exit status, and terminates only its own process tree on timeout. Application databases and evidence live outside the package and source tree. This command is a repeatable feasibility check, not an additional scheduler or release pipeline.

## References

Verified 15 September 2026: [better-sqlite3 13 and Node-API](https://github.com/WiseLibs/better-sqlite3/releases/tag/v13.0.0), [13.0.3 package and prebuilt layout](https://github.com/WiseLibs/better-sqlite3/tree/v13.0.3), [Drizzle SQLite integration](https://orm.drizzle.team/docs/sqlite/get-started-sqlite), [Electron native-module guidance](https://www.electronjs.org/docs/latest/tutorial/using-native-node-modules), and [manual application distribution](https://www.electronjs.org/docs/latest/tutorial/application-distribution). Runtime evidence, rather than general compatibility guidance, determines whether this exact native artifact works.
