# Quality foundation

B01 / #94 establishes developer checks, not an application or an unattended merge system.

## Reproduce from a clean checkout

Install Node 24.19.0 (also pinned in `.node-version`) and npm 12.0.2 (pinned in `packageManager`), then run:

```text
npm ci --ignore-scripts
npm run quality
```

Individual commands: `npm run typecheck`, `npm run format:check`, `npm run lint`, `npm run boundaries`, `npm run test:coverage`, `npm run verify:gates`, and `npm run check:plan`. `npm run format` applies formatting. Dependencies are exact and locked. CI installs the pinned npm version on its disposable runner. npm 10 on the development host hit an internal resolver error with current optional peers; npm 12 resolves the locked graph. Vite 7.3.6 and Vitest 4.1.11 are compatible patched pins. TypeScript 5.9.3 is deliberately within typescript-eslint's supported range; no tool is fetched dynamically by test commands. CI runs the same checks on Linux and Windows. There is no application package/build command yet. #3 adds the source environments and commands described in [the TypeScript guide](../architecture/TYPESCRIPT.md).

The strict compiler checks source, tests, and TypeScript tooling. ESLint forbids unsafe/untyped code. Dependency Cruiser checks unresolved imports, cycles (including type imports), pure domain dependencies, application-to-adapter/infrastructure imports, and cross-module internal imports. Node built-ins are forbidden in both domain and application code, including type-only imports. The checker matches the resolved dependency classification `core`, which recognizes both bare and `node:` imports; raw protocol prefixes are not resolved paths. Service feature modules use `src/service/modules/<name>/index.ts` as their public contract. The renderer, service, and shared-contract source packages expose `index.ts` entrypoints and have separately checked compiler environments. Extend rules and their negative fixtures as real boundaries appear; aliases alone are not a guard.

`verification/fixtures` contains intentionally invalid, synthetic examples. `verify:gates` invokes the actual compiler, formatter, linter, import checker, and coverage runner, requiring both a failing exit and the expected diagnostic. These fixtures are excluded from ordinary checking and application coverage. Historical `docs/ideation` scripts and generated design studies are preserved as approved planning evidence, excluded from formatting/linting, and validated through the existing catalogue/plan consistency validator. They are not application source.

## Coverage policy

The first report covers real **quality tooling**, explicitly including all `tooling/**/*.ts` whether tests import it or not. Future `src/**/*.{ts,tsx}` files automatically join the report, including files never imported by a test. Only declarations (no executable code) and colocated test files are excluded. Generated build outputs, dependencies, planning studies, test code, and synthetic gate fixtures are outside the source include set. Do not put hand-written production code outside `src` or hide it in a generated directory. Any future generated-source exclusion needs a named generator and review.

There is currently no executable application behavior, application baseline, or numerical application threshold. #3 adds empty public source entrypoints; these are not an application baseline. Tooling coverage is not a proxy for application readiness. JSON/LCOV preserve per-file identities so `src/` and `tooling/` can be distinguished. Local artifacts: `coverage/quality/index.html`, `coverage/quality/lcov.info`, `coverage/quality/coverage-final.json`, and `coverage/quality/coverage-summary.json`. CI uploads `coverage-ubuntu-latest` and `coverage-windows-latest`, retained for 14 days. Synthetic coverage evidence is separately stored in `coverage/verification`; never include it in application totals.

Rollout:

1. From the first real application tests, collect line and branch reports over **all eligible source**, together with behavior/failure-path evidence. New executable files must have relevant tests even while aggregate percentages are informational.
2. At the first runnable application slice (#11/#13), review the per-module baseline and uncovered paths. Commit the measured baseline, date/head SHA, exclusions, and justified line/branch thresholds in the same independently reviewed change. Enforce those thresholds in the runner; do not lower them to accommodate a failure.
3. Apply stronger, separately reviewed per-file/module thresholds for authorization, revision validation, transactions, migrations, restore/recovery, and resource retention when introduced. Exercise stale writes, rollback, upgrade failure, retained-resource recovery, and interrupted operations; percentage alone never substitutes for these tests. Critical branches should all have purposeful tests; any unreachable or platform-specific branch needs a documented rationale.

The synthetic coverage verification proves a never-imported file has 0% line and branch coverage and that demanding 100% fails. Those demonstration percentages are not application policy.

## CI result and trust boundary

`ariadne/ci` depends on `quality` (both matrix runners) and `controls`, runs with `always()`, and accepts exactly those jobs with result `success`. Missing, malformed, extra, failed, cancelled, skipped, neutral, or unknown results fail closed. Unit tests exercise these cases. A cancelled aggregate or missing workflow is not a pass. No path filters or docs-only success jobs bypass validation; docs-only changes run the same relevant checks.

PR builds use GitHub-hosted runners, read-only contents permission, no secrets, no merge/admin/check-signing token, no persisted checkout credential, no privileged `pull_request_target` execution, and immutable Action pins. `npm ci --ignore-scripts` avoids dependency lifecycle hooks. Add narrowly reviewed native builds when needed; do not introduce a credential to make a build succeed.

The control job reads the comparison program from the accepted base, not the proposed replacement. It fails on changes to workflow/configuration, tooling, gate tests, lockfiles, agent instructions, and automation/quality policy. This deliberately conservative guard has no PR label/comment bypass. Legitimate control updates need a separate independent control-system review and integration through the documented bootstrap/controller process; this PR does not implement a trusted review override. The only initial bootstrap exception is the exact empty-README base `771ec1ab1dc02b0de84df51c0175767779dc26f5`, which has no policy to execute. Its visible warning is not an approval. After initial integration, ordinary PRs use the accepted implementation. Post-merge control changes also remain non-green pending that separate process.

**GitHub enforcement is unavailable on the current private-repository plan.** These PR-authored workflows and visible check names are evidence, not a security boundary: an author can edit/remove a workflow, spoof a name, or bypass failed checks with available repository permissions. The comparison helps detect weakening when the approved workflow runs; it cannot protect its own invocation. Separate independent review must inspect the base/head workflow diff and actual job producers. Before unattended merging, install a separately credentialed trusted policy/review producer, validate check identity and SHA, and obtain server-enforced protections (or explicitly approve a different operating policy). This task changes no billing, visibility, rulesets, branch protection, or merge settings.

`ariadne/review`, `ariadne/policy`, controller ledger/reconciliation, trusted attestations, and unattended dispatch/merging are **not implemented or activated**. CI success does not authorize this implementation task to merge or close #94. Independent Astra implementation and additional control-system review must verify the exact base/head before integration.

## Executable control inventory

The accepted-base guard covers gate code even when stored under historical documentation. `docs/ideation/2026-09-14/validate-plan.cjs` is an explicit control path because `check:plan` executes it in required CI. Its only executable imports are Node's `fs`, `path`, and `assert/strict`; it has no repository-local executable dependencies. Node and dependency versions remain covered by the runtime, package, lockfile, and workflow controls.

The B01 execution audit follows the workflow and package scripts through their local imports/configuration:

| Required execution        | Protected local control surface                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------ |
| Install/runtime selection | `.github/**`, `.node-version`, `package.json`, `package-lock.json`, `.npmrc`                           |
| Type, format, lint        | `tsconfig*.json`, `.prettier*`, `eslint.config.mjs`, locked dependencies                               |
| Import boundaries         | `tooling/check-boundaries.ts`, `dependency-cruiser.config.cjs`, TypeScript configuration               |
| Coverage and unit tests   | `vitest.config.ts`, `tests/**`, tested `tooling/**`, locked dependencies                               |
| Gate verification         | `verification/**` including nested configs/fixtures, imported root lint configuration and `tooling/**` |
| Planning consistency      | `docs/ideation/2026-09-14/validate-plan.cjs`                                                           |
| Accepted-base comparison  | `tooling/control-changes-cli.ts`, `tooling/control-changes.ts`, workflow extraction/invocation         |
| Aggregate                 | `tooling/aggregate-cli.ts`, `tooling/aggregate.ts`, workflow requirements                              |

Historical Markdown/JSON snapshots are data checked by the validator; they do not select required jobs, exemptions, or coverage thresholds. Their ordinary edits are therefore not classified as executable controls. The real-Git regression demonstrates that data-only edits pass the control comparison, corrupt blocker data still fails the original validator, and a candidate replacing that validator with a passing no-op is rejected by the program extracted from the accepted base. If a future data/configuration file starts selecting gate requirements, protect it in the same reviewed change. Historical generators and publishing scripts are not invoked by current CI; adding a new executable entry point or local control dependency requires updating this inventory, the guard, and regression coverage.

## Pipeline growth

#3 reuses this package/lockfile and adds strict source package environments; desktop runtime and packaging arrive with their assigned issues. #11 extends real tests and establishes coverage evidence. #13 integrates full application CI and Windows package smoke tests. Add mandatory job IDs to both workflow `needs` and the aggregate's expected set, with missing/skipped/failure regression cases, whenever a new runnable check becomes required.

- Persistence: real disposable SQLite databases, constraints, atomic commits, stale writes, serialized writes, supported old-format fixtures, failed-upgrade recovery; no personal workspace data or database reset to mask failure.
- Browser/desktop: keyboard/focus, loading/empty/error states, shared operation behavior, autosave and unsaved-edit protection; deterministic fixtures and captured failure diagnostics on suitable runners.
- Windows packages: build native dependencies without privileged tokens, install/unpack a real artifact, launch, persist, relaunch, verify resources and recovery, publish test logs. Add this only once runnable; no placeholder green package job.

See `EVIDENCE.md` for recorded verification and remaining integration gates.
