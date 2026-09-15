# Quality foundation

B01 / #94 establishes developer checks, not an application or an unattended merge system.

## Reproduce from a clean checkout

Install Node 24.19.0 (also pinned in `.node-version`) and npm 12.0.2 (pinned in `packageManager`), then run:

```text
npm ci --ignore-scripts
npm run quality
```

Individual commands: `npm run build` (all strict type checks, then the Vite renderer, desktop and preload bundles), `npm run typecheck`, `npm run format:check`, `npm run lint`, `npm run boundaries`, `npm run test:coverage`, `npm run verify:gates`, and `npm run check:plan`. `npm run format` applies formatting. Dependencies are exact and locked. CI installs the pinned npm version on its disposable runner. npm 10 on the development host hit an internal resolver error with current optional peers; npm 12 resolves the locked graph. Vite 7.3.6 and Vitest 4.1.11 are compatible patched pins. TypeScript 5.9.3 is deliberately within typescript-eslint's supported range; no tool is fetched dynamically by test commands. CI runs the same checks on Linux and Windows. Renderer build/development commands and local asset checks are documented in [the Vite guide](../architecture/VITE.md). The Electron shell and Windows runtime probe are described in [the desktop guide](../architecture/ELECTRON.md). `npm run desktop:install` explicitly installs only the pinned Electron binary; `npm run test:desktop` launches the built production entry on Windows and preserves runtime evidence. CI compilation does not require the binary; runtime observations are distinct from portable unit coverage. Use `npm run package:windows` for the unsigned Windows x64 Forge/Squirrel installer and `npm run test:installer` for the real installation/replacement proof; see `docs/architecture/WINDOWS-INSTALLER.md`. #3 adds the source environments and commands described in [the TypeScript guide](../architecture/TYPESCRIPT.md).

The strict compiler checks source, tests, and TypeScript tooling. ESLint forbids unsafe/untyped code. Dependency Cruiser checks unresolved imports, cycles (including type imports), pure domain dependencies, application-to-adapter/infrastructure imports, and cross-module internal imports. Node built-ins are forbidden in both domain and application code, including type-only imports. The checker matches the resolved dependency classification `core`, which recognizes both bare and `node:` imports; raw protocol prefixes are not resolved paths. Service feature modules use `src/service/modules/<name>/index.ts` as their public contract. The renderer, service, and shared-contract source packages expose `index.ts` entrypoints and have separately checked compiler environments. Extend rules and their negative fixtures as real boundaries appear; aliases alone are not a guard.

`verification/fixtures` contains intentionally invalid, synthetic examples. `verify:gates` invokes the actual compiler, formatter, linter, import checker, and coverage runner, requiring both a failing exit and the expected diagnostic. These fixtures are excluded from ordinary checking and application coverage. Historical `docs/ideation` scripts and generated design studies are preserved as approved planning evidence, excluded from formatting/linting, and validated through the existing catalogue/plan consistency validator. They are not application source.

## Coverage policy

Issue #9 adds real disposable SQLite regression tests to the existing coverage run, using the Node-API binary shipped in the locked better-sqlite3 package without lifecycle scripts. The separate Windows x64 `npm run test:native` creates a minimal unpacked distribution and verifies native loading, process restart and failed-migration recovery; it is not the future Forge/installer CI gate. See [native evidence and limitations](NATIVE-SQLITE-EVIDENCE.md). The narrow Drizzle runtime adapter remains included in all source checks and coverage; its upstream generic type inference has not been adopted.

The first report covers real **quality tooling**, explicitly including all `tooling/**/*.ts` whether tests import it or not. Future `src/**/*.{ts,tsx}` files automatically join the report, including files never imported by a test. Only declarations (no executable code) and colocated test files are excluded. Generated build outputs, dependencies, planning studies, test code, and synthetic gate fixtures are outside the source include set. Do not put hand-written production code outside `src` or hide it in a generated directory. Any future generated-source exclusion needs a named generator and review.

The React foundation (#5) adds real renderer behavior tests, with no numerical application threshold yet. See [renderer behavior and evidence](../architecture/REACT.md). #3 adds source boundaries and #4 adds a renderer entrypoint importing styles; toolchain tests are not an application baseline. Tooling coverage is not a proxy for application readiness. JSON/LCOV preserve per-file identities so `src/` and `tooling/` can be distinguished. Local artifacts: `coverage/quality/index.html`, `coverage/quality/lcov.info`, `coverage/quality/coverage-final.json`, and `coverage/quality/coverage-summary.json`. CI uploads `coverage-ubuntu-latest` and `coverage-windows-latest`, retained for 14 days. Synthetic coverage evidence is separately stored in `coverage/verification`; never include it in application totals.

Rollout:

1. From the first real application tests, collect line and branch reports over **all eligible source**, together with behavior/failure-path evidence. New executable files must have relevant tests even while aggregate percentages are informational.
2. At the first runnable application slice (#11/#13), review the per-module baseline and uncovered paths. Commit the measured baseline, date/head SHA, exclusions, and justified line/branch thresholds in the same independently reviewed change. Enforce those thresholds in the runner; do not lower them to accommodate a failure.
3. Apply stronger, separately reviewed per-file/module thresholds for authorization, revision validation, transactions, migrations, restore/recovery, and resource retention when introduced. Exercise stale writes, rollback, upgrade failure, retained-resource recovery, and interrupted operations; percentage alone never substitutes for these tests. Critical branches should all have purposeful tests; any unreachable or platform-specific branch needs a documented rationale.

The synthetic coverage verification proves a never-imported file has 0% line and branch coverage and that demanding 100% fails. Those demonstration percentages are not application policy.

## CI result and trust boundary

`ariadne/ci` depends on `quality` (both matrix runners) and `controls`, runs with `always()`, and accepts exactly those jobs with result `success`. Missing, malformed, extra, failed, cancelled, skipped, neutral, or unknown results fail closed. Unit tests exercise these cases. A cancelled aggregate or missing workflow is not a pass. No path filters or docs-only success jobs bypass validation; docs-only changes run the same relevant checks.

PR builds use GitHub-hosted runners, read-only contents permission, no secrets, no merge/admin/check-signing token, no persisted checkout credential, no privileged `pull_request_target` execution, and immutable Action pins. `npm ci --ignore-scripts` avoids dependency lifecycle hooks. Add narrowly reviewed native builds when needed; do not introduce a credential to make a build succeed.

The control job classifies changes using `tooling/control-changes.ts` extracted from the accepted base and the separately reviewed `tooling/control-report.ts` adapter from the candidate. Its report identifies the full base/head SHAs and protected paths, requests independent control review when necessary, and always records `mergeAuthorized: false`. Job success means classification and report publication completed; it does not approve protected changes. Invalid revisions, missing Git objects, extraction errors and missing report artifacts remain failures. The retained `assertNoControlChanges` API and CLI still reject protected changes and keep their negative tests; the reporting workflow does not relabel those historical refusals as successful.

**GitHub enforcement is unavailable on the current private-repository plan.** These PR-authored workflows and visible check names are evidence, not a security boundary: an author can edit/remove a workflow, spoof a name, or bypass failed checks with available repository permissions. The coordinator separately recomputes accepted-base classification, inspects actual independent subagent reports and check producers, and authorizes an exact candidate only with the required reviews, fresh complete CI and, for protected changes, a recorded control decision under [CONTROL-INTEGRATION.md](../automation/CONTROL-INTEGRATION.md). This is coordinator-enforced verification, not GitHub-enforced protection or credential isolation. Author-supplied JSON, labels, comments and candidate-generated green checks cannot authorize integration. Any base/head change requires renewed evidence. Billing, visibility, rulesets, branch protection and merge settings are unchanged.

Issue #99 supplies synchronous orchestration and external-ledger receipt/validation helpers. They do not authenticate supplied evidence, create a second scheduler, grant merge authority or prove a live end-to-end coordinator cycle. The existing coordinator remains the scheduler and sole merge actor; operational receipts stay outside Git. `ariadne/review`, `ariadne/policy`, signed attestations, an autonomous deterministic dispatcher and server-enforced protection remain unimplemented. CI success does not authorize an issue task to merge or close its issue. Independent implementation review, additional control review for protected changes, and the coordinator's exact-candidate decision remain required; all mandatory CI results must still succeed.

## Executable control inventory

The accepted-base classifier covers gate code even when stored under historical documentation. `docs/ideation/2026-09-14/validate-plan.cjs` is an explicit control path because `check:plan` executes it in required CI. Its only executable imports are Node's `fs`, `path`, and `assert/strict`; it has no repository-local executable dependencies. Node and dependency versions remain covered by the runtime, package, lockfile, and workflow controls.

The execution audit follows the workflow and package scripts through their local imports/configuration:

| Required execution             | Protected local control surface                                                                                                                 |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Install/runtime selection      | `.github/**`, `.node-version`, `package.json`, `package-lock.json`, `.npmrc`                                                                    |
| Renderer build                 | `vite.config.ts`, locked Vite dependency; `tests/renderer-toolchain.test.ts` exercises real CLI builds and local URLs                           |
| Type, format, lint             | `tsconfig*.json`, `**/tsconfig*.json`, `.prettier*`, `eslint.config.mjs`, locked dependencies                                                   |
| Import boundaries              | `tooling/check-boundaries.ts`, `dependency-cruiser.config.cjs`, TypeScript configuration                                                        |
| Coverage and unit tests        | `vitest.config.ts`, `tests/**`, tested `tooling/**`, locked dependencies                                                                        |
| Gate verification              | `verification/**` including nested configs/fixtures, imported root lint configuration and `tooling/**`                                          |
| Planning consistency           | `docs/ideation/2026-09-14/validate-plan.cjs`                                                                                                    |
| Accepted-base classification   | `tooling/control-changes.ts`, `tooling/control-report.ts`, workflow extraction/invocation; retained denial CLI `tooling/control-changes-cli.ts` |
| Coordinator receipt validation | `tooling/orchestration.ts`, `tooling/orchestration-ledger.ts`, `docs/automation/**`                                                             |
| Aggregate                      | `tooling/aggregate-cli.ts`, `tooling/aggregate.ts`, workflow requirements                                                                       |

Historical Markdown/JSON snapshots are data checked by the validator; they do not select required jobs, exemptions, or coverage thresholds. Their ordinary edits are therefore not classified as executable controls. The retained real-Git regression demonstrates that data-only edits pass the denial API, corrupt blocker data still fails the original validator, and replacing that validator with a passing no-op is rejected by the denial program extracted from the accepted base. The reporting workflow instead emits classification evidence for separate coordinator authorization. If a future data/configuration file starts selecting gate requirements, protect it in the same reviewed change. Historical generators and publishing scripts are not invoked by current CI; adding a new executable entry point or local control dependency requires updating this inventory, the classifier, and regression coverage.

## Pipeline growth

The optional Windows installer entry points use `forge.config.cjs`, `tooling/windows-installer-tools.ts`, `tooling/windows-installer-proof.ts` and `tooling/windows-installed-window.ts`. The accepted `*.config.cjs`/`tooling/**` patterns already classify these as controls. Tests load the actual exported Forge configuration to check its package whitelist, native rebuild settings and lifecycle behavior. The thin CommonJS configuration is outside the existing TypeScript coverage glob; its preparation helper and all other new TypeScript tooling remain eligible without exclusions. See [the incomplete installer checkpoint](WINDOWS-INSTALLER-EVIDENCE.md) for the exact validation limits.

#3 reuses this package/lockfile and adds strict source package environments; desktop runtime and packaging arrive with their assigned issues. #11 extends real tests and establishes coverage evidence. #13 integrates full application CI and Windows package smoke tests. Add mandatory job IDs to both workflow `needs` and the aggregate's expected set, with missing/skipped/failure regression cases, whenever a new runnable check becomes required.

- Persistence: real disposable SQLite databases, constraints, atomic commits, stale writes, serialized writes, supported old-format fixtures, failed-upgrade recovery; no personal workspace data or database reset to mask failure.
- Browser/desktop: keyboard/focus, loading/empty/error states, shared operation behavior, autosave and unsaved-edit protection; deterministic fixtures and captured failure diagnostics on suitable runners.
- Windows packages: build native dependencies without privileged tokens, install/unpack a real artifact, launch, persist, relaunch, verify resources and recovery, publish test logs. Add this only once runnable; no placeholder green package job.

See `EVIDENCE.md` for recorded verification and remaining integration gates.
