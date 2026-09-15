# Electron shell verification

Issue **#6**, catalogue **186**. See [the desktop architecture and commands](../architecture/ELECTRON.md). This evidence concerns the unpackaged Windows shell and synthetic React examples. It establishes no installer, persistence, migration, or representative-workspace performance result.

## Portable checks

The exact Node 24.19.0/npm 12.0.2 toolchain completed `npm ci --ignore-scripts` against the lockfile: 240 packages installed, npm audit reported 0 vulnerabilities. The separately invoked pinned Electron 44.3.0 installer verified/extracted the Windows binary. No blanket dependency lifecycle scripts were enabled.

`npm run quality` passes for this candidate: all six strict TypeScript configurations; renderer, desktop and preload builds; formatting; strict lint; import boundaries; 137 tests with coverage; 61 negative gate tests; dated plan validation. Full logs and candidate identity are preserved outside Git by the issue task.

`tests/desktop-security.test.ts` includes 20 checks for zero-argument/main-frame/owning-window/document validation, response shape, exact asset URLs and methods, CSP/error responses, missing/partial build output, unknown assets, and the immutable loaded asset map. `verification/typescript.test.ts` adds desktop/preload compiler and import-negative examples without narrowing existing coverage discovery, weakening diagnostics, or lowering thresholds.

All eligible production and tooling files remain in the coverage report. Real Electron main/preload execution is observed by the separate runtime harness; it is not counted as instrumented Vitest coverage. The runtime harness is itself reported, including uncovered lines. Bootstrap/tooling percentages remain distinct from the future reviewed application baseline.

## Windows runtime methodology

`npm run test:desktop` launches the actual built production `dist/desktop/main.cjs`, using its actual bundled sandbox preload and renderer. Only the test runner supplies a loopback Node-inspector flag; normal `npm run desktop` has no debugging transport or test API. Each launch has a fresh disposable Chromium profile. The harness owns and shuts down its processes, preserving stdout/stderr, failed attempts, build SHA256 hashes, screenshots and raw process metrics under `.quality-tmp/issue-6-runtime/<timestamp>` for external archival.

Startup measures process launch through visible Workspace and a valid bootstrap bridge response, including inspector attachment/polling overhead. Memory is sampled two seconds later with Electron `app.getAppMetrics()`. Working set and private-byte values are reported by Electron in KiB; summed working sets double-count shared pages and are not exclusive application RAM. Three sequential fresh-profile launches are observations on one machine, not cold-boot statistics or a performance threshold.

The runtime checks use actual renderer keyboard events for the existing recovery example. Native crash-dialog choice is supplied through the test inspector; the production crash handler, reload, new renderer and preload execute normally. This tests the Retry operation, not native-dialog keyboard accessibility.

## Preserved diagnostic failures

Initial sandbox-account launch failed in the GPU subprocess before the application appeared. Normal-user execution retained Electron/Chromium sandboxing and launched successfully. Early harness failures involved hidden-process startup flags, complete keyboard event sequences, and navigation event ordering. They remain failed observations.

The paused crash check queried renderer JavaScript in the dying-frame/reload gap. A 20-second inspector timeout was collapsed to `null` inside a 15-second polling loop. Electron 44.3.0 can log the same CSP warning for a blocked iframe as for another navigation failure; the preceding same-origin iframe probe supplied that warning's candidate source. The final bounded correction records timestamped main-process crash/frame/load/process evidence and waits for a fresh loaded renderer before querying it. It preserves the injected iframe and all production CSP/navigation restrictions. Screenshots wait for compositor progress rather than assuming a DOM update is already painted.

Primary diagnosis: [Electron 44 navigation warning implementation](https://github.com/electron/electron/blob/v44.3.0/shell/browser/api/electron_api_web_contents.cc#L2382-L2394), [renderer JavaScript dispatch](https://github.com/electron/electron/blob/v44.3.0/lib/browser/api/web-contents.ts#L145-L164), and [main-frame filtering for loadURL](https://github.com/electron/electron/blob/v44.3.0/lib/browser/api/web-contents.ts#L304-L315).

## Observed acceptance and measurements

The complete three-launch run on **15 September 2026, 07:51 UTC** passed. It used Windows 10.0.26200 x64, an Intel Core i7-8850H and 31.92 GiB physical RAM. Electron 44.3.0 reported Chromium 152.0.7977.78/embedded Node 24.20.0; the harness used host Node 24.19.0.

| Launch | Visible Workspace plus bridge | Sum of process working sets | Sum of private bytes |
| ------ | ----------------------------: | --------------------------: | -------------------: |
| 1      |                        818 ms |                  308.02 MiB |           198.20 MiB |
| 2      |                        702 ms |                  311.00 MiB |           200.55 MiB |
| 3      |                        884 ms |                  308.24 MiB |           196.80 MiB |

The first launch's two-second idle sample breaks down as follows. These are Electron's process measurements, not an independent OS memory profiler:

| Process         | Working set | Private bytes | Runtime sandbox observation            |
| --------------- | ----------: | ------------: | -------------------------------------- |
| Main/browser    |  103376 KiB |     73384 KiB | Main process, unsandboxed              |
| GPU             |   85236 KiB |     88212 KiB | Sandboxed                              |
| Network utility |   49176 KiB |     12780 KiB | Unsandboxed utility                    |
| Renderer        |   77628 KiB |     28584 KiB | Sandboxed; Windows integrity untrusted |

This demonstrates the required renderer isolation; it does not claim every Electron process is sandboxed. The application exposes no network/content/storage operation through main or the utility process. The measured memory cost is an initial Electron feasibility observation, to be revisited with real content and packaging.

The first launch exercised the complete probe set; the second and third verified fresh-profile relaunch, visible Workspace, bridge and sandbox metrics. Observed checks include:

- Only `getShellInfo` is exposed; valid metadata succeeds, extra arguments reject, and Node/raw Electron/IPC globals are absent in the renderer. Pure guard tests separately cover wrong owner, subframe, missing frame, wrong document and raw arguments; no forged-runtime-sender claim is made.
- Real Enter/Tab/Enter activates the sample recovery path and Retry. Correct Workspace, error, recovered sample and crash-recovered screenshots were visually inspected for readable content, focus rings and clipping.
- Injected inline/remote scripts, same-origin iframe, network/file fetch, notification permission, new-window and renderer navigation attempts are denied. The ordinary fragment route remains intact.
- A same-origin download emitted `will-download` with default prevented; its isolated download directory remained empty.
- With the blocked iframe still present, an actual forced renderer crash invoked the production Retry path. Timestamped events identified the earlier CSP error as `isMainFrame:false`, followed by a crash, a new OS renderer PID, completed entry loading, restored Workspace and a valid bridge. Production security settings were unchanged.
- All three launches shut down and owned-process checks found no Electron processes left.

The earlier interrupted suite included a **21.611 s** first-launch observation. That complete first launch passed the probes, but its second launch exposed a separate early-inspector initialization race. It remains an incomplete run and a retained slow observation; it was not discarded or relabeled as a complete baseline. The final correction waits for main-module readiness before accessing Electron. No cold-start or statistical performance claim is made from either run.

Successful raw evidence directory: `.quality-tmp/issue-6-runtime/2026-09-15T07-51-49.169Z`. `results.json` contains all raw metrics and SHA256 hashes of the exact executed build; `source-hashes.json`, screenshots and launch logs are preserved with it outside Git. All preceding failed/incomplete run directories are retained. The candidate packet provides the exact Git base/head, protected paths and external evidence manifest; this contributor evidence is not an independent review or merge authorization.
