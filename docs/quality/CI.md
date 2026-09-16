# Pull-request application verification

Issue [#13](https://github.com/thomasmuys/ariadne/issues/13), catalogue **A02**, extends the existing `.github/workflows/quality.yml`. Every pull request and push to `main` runs the same mandatory workflow, including documentation changes. No release or daily-use build is authorized by a successful check alone.

## Required green checks

Before merging an exact candidate, the coordinator must observe all four checks from the current complete **Quality** workflow run and GitHub Actions producer:

| Check                      | Required behavior                                                                                                                                                                                                                                  |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Quality (ubuntu-latest)`  | Pinned clean install; strict type checks and production renderer/main/preload builds; format, lint, import boundaries, unit and real SQLite tests with coverage, negative gate verification, published-plan validation; production Chromium smoke. |
| `Quality (windows-latest)` | The same checks and Chromium smoke, followed by the pinned Electron binary installation, real Forge/Squirrel make, and smoke of that unpacked packaged executable.                                                                                 |
| `Accepted control policy`  | Accepted-base classification and a retained base/head report; protected changes still need independent review and coordinator authorization.                                                                                                       |
| `ariadne/ci`               | Requires exactly `quality` and `controls` to succeed. Both quality matrix runners must succeed; failed, missing, cancelled or skipped required jobs never pass.                                                                                    |

The job names, accepted-base control classification and aggregate algorithm are unchanged. Browser and package checks are ordinary required steps inside `quality`, with no retry or continue-on-error. A failure stops later execution and fails that matrix job and the aggregate. The quality job has a 30-minute total bound to include downloads and packaging; browser/Electron installation steps have five minutes each, Forge make ten minutes, and each smoke command three minutes. Existing individual test and harness deadlines remain unchanged.

Use the exact base/head, live job/run identities, independent review and protected-file decision described in [the operating model](../automation/OPERATING-MODEL.md). The private account still has coordinator-enforced verification rather than GitHub-enforced branch protection. This change adds no repository rules, credentials, privileged workflow, signing or update service.

## Reproducible execution and synthetic data

The existing Node **24.19.0**, npm **12.0.2**, exact dependency versions and lockfile remain binding. Hosted runners use `npm ci --ignore-scripts`; the explicit `desktop:install` command installs only the locked Electron binary. Forge reuses the locked Node-API prebuild and checks its packaged hash, without native rebuilds or enabling dependency lifecycle scripts.

The existing `npm run build` performs all type checks before the quality tests. `npm run test:coverage` includes real isolated SQLite integration tests. Both operating systems install the locked Playwright Chromium with `npm run browser:install -- --with-deps`, using [Playwright's documented CI host prerequisites](https://playwright.dev/docs/ci), then run `npm run test:browser` against the production preview. The existing runner owns its fresh browser context and server, with one worker and no retries.

Windows runs `npm run package:windows` with Forge output under the runner's temporary directory. It then passes the generated `AriadneDesktopDevelopment-win32-x64/AriadneDesktopDevelopment.exe` and expected version `0.0.0` to `npm run test:packaged`. The command verifies the actual packaged runtime identity, visible window, keyboard navigation, dialog focus, recovery and normal window-close exit. Each run creates a fresh synthetic profile and unrelated working directory under a dedicated temporary parent outside the checkout and distribution. No existing installation or personal workspace is opened. This lane makes an unsigned installer but tests its unpacked application; the accepted separate `test:installer` replacement proof is not repeated in each PR.

These are integration gates for the current synthetic workspace and existing SQLite behavior tests. They do not establish future product editing, autosave, storage or migration behavior. No data schema, public contract, resource reference or migration changes here. The [SQLite fixture baseline](SQLITE-FIXTURES.md) remains enforced; owning feature issues must establish their actual application coverage thresholds.

## Diagnostics and reproduction

The workflow uploads diagnostics on success or failure after a relevant step starts, retaining them for **14 days**:

- `coverage-ubuntu-latest` and `coverage-windows-latest`: the existing real coverage and separate negative-gate reports.
- `browser-smoke-ubuntu-latest` and `browser-smoke-windows-latest`: test result JSON, renderer hashes, observations, intermediate screenshots, and a trace/final screenshot when a page-level failure permits capture.
- `windows-package-smoke`: Forge console and available Squirrel logs; packaged command log, candidate/distribution hashes, result JSON, lifecycle trace and screenshots. Uploads select only diagnostic files, excluding installers, dependency trees and synthetic profile caches.
- `accepted-control-report`: the existing accepted-base control report, always with `mergeAuthorized: false`.

Missing required artifact output fails its upload. A prerequisite failure may skip the smoke entirely; available Actions logs and earlier artifacts diagnose that failure, and the skipped smoke does not become passing evidence. Job cancellation, runner loss or a hard job timeout can prevent artifact collection; that run cannot satisfy the gate. No automatic retry deletes or overwrites a failed attempt's evidence. Hosted synthetic profiles last only for the disposable runner's lifetime; download the retained diagnostic artifact before expiry for durable review evidence.

For local reproduction, follow [the smoke commands](SMOKE.md) and [Windows packaging prerequisites](../architecture/WINDOWS-INSTALLER.md). Preserve a failed browser output directory before a local rerun, since Playwright clears that output on its next invocation. Packaged smoke keeps each unique external evidence directory. A manual observation is separate evidence and never changes a failed automated result to success.
