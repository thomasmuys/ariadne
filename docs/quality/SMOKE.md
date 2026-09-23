# Browser and packaged desktop smoke

Issue #12, catalogue **212** adds a repeatable smoke journey over the accepted synthetic, read-only workspace. It checks rendered startup, real Tab/Enter navigation, route heading focus, return-link focus, Radix dialog focus and Escape dismissal, and keyboard recovery through Retry. Both hosts run `tooling/smoke-scenario.ts`. This is a toolchain smoke foundation; it does not certify future editing, persistence, migration, or autosave operations.

## Browser

With Node 24.19.0 and npm 12.0.2:

```text
npm ci --ignore-scripts
npm run browser:install
npm run build
npm run test:browser
```

The exact locked `@playwright/test` version selects Chromium. `browser:install` explicitly installs that browser; it does not enable dependency lifecycle scripts. Linux runners may additionally need Playwright's documented OS prerequisites. The test starts and stops its own production Vite preview at `127.0.0.1:4173`; an occupied port fails instead of reusing an unknown app. No development server, installed browser profile, or desktop bridge is used. One fresh isolated browser context runs with one worker and no retries.

The runner writes `.quality-tmp/browser-smoke/result.json` and per-test artifacts: renderer SHA-256 manifest, observations (completed stages, browser version, console and request errors), intermediate screenshots, and a trace plus final screenshot on failure. Missing browser installation and server startup failures remain failed runs even when no page exists to capture. Playwright clears its output directory on the next run: copy the entire evidence directory before rerunning a failure. Open a retained trace with the locally installed `node_modules/.bin/playwright show-trace <absolute trace.zip>` command. Renderer console exceptions, failed requests and HTTP error responses fail the smoke.

## Packaged Windows desktop

Use an actual Forge package, either the unpacked application from `package:windows` or a separately installed proof distribution. The command accepts an absolute executable and its expected version:

```text
npm run desktop:install
npm run package:windows
npm run test:packaged -- "C:\absolute\checkout\out\AriadneDesktopDevelopment-win32-x64\AriadneDesktopDevelopment.exe" 0.0.0
```

`test:packaged` does not install, replace or uninstall anything. It creates a unique `AriadnePackagedSmoke-*` directory in the OS temporary directory with its own synthetic profile and unrelated working directory. It reuses the accepted installed-window inspector and graceful-close proof, checks `app.isPackaged`, runtime version, executable, profile path and visible window, then runs the same keyboard journey. The application receives only the existing `--user-data-dir` override and a loopback inspector argument supplied for this owned test process. Normal startup and the public preload contract are unchanged. The existing `test:desktop` harness also now places its profiles in unique external temporary directories.

Installed-window startup observes the same selected native window until it is both visible and finished loading, within the existing 20-second allowance shared with application-module readiness. Loading completion alone can precede Electron's `ready-to-show` event and the application's own `show()`. The harness never shows or replaces the selected window to satisfy the check. Each startup observation is retained in the lifecycle trace; a permanently hidden, destroyed or crashed window, process exit, inspector error or late response remains a failure. The final runtime visibility assertion, required screenshots, keyboard journey and normal-close checks still apply. Focused regressions execute the actual inspector expression against delayed native-window states and reject the former loading-only predicate. Real hosted packaged screenshots provide the separate painted-window observation.

The printed evidence directory retains `candidate.json` (Git identity/status and complete distribution hashes), `result.json`, process log, timestamped lifecycle trace, screenshots and synthetic profile on success or failure. A failed assertion attempts a screenshot and records capture failure when the renderer is unavailable; diagnostic failure never changes the original result to a pass. Cleanup closes only the owned application. A successful run requires observed normal window close and exit code zero. These artifacts are local diagnostics, not authenticated merge authorization. Keep them outside Git and retain failure directories for inspection.

The #279 packaged lane now also creates a note with keyboard input, saves its
title and body, closes the real executable, relaunches it with the same
synthetic profile, and reopens the stable item ID. It inspects the closed
profile's accepted row and revision count, then uses a second supported note
command to produce a stale save and captures the still-visible local draft.
`note-result.json`, `note-process.log`, `note-saved.png` and
`note-stale-draft.png` are retained beside the existing artifacts.

This narrower smoke does not replace the accepted real install/replacement/native-data proof (`test:installer`) or renderer security/crash checks (`test:desktop`). #111 owns post-crash painted-frame readiness; #113 owns the separate protected test-timeout work. #13 runs browser smoke on both hosted quality runners and Forge package smoke on Windows as mandatory steps. See [CI checks and diagnostics](CI.md); existing required job names and aggregate semantics remain unchanged.

The desktop crash check requires a replacement process, the Workspace heading and
typed bridge, then two visible animation frames within the existing shared
15-second recovery allowance before `crash-recovered.png`. It subsequently sends
Tab and Enter without calling native `focus()` or `show()`, opens the welcome
item on that same replacement PID, checks heading focus, and captures
`crash-recovered-keyboard.png`. Both images remain required. A hidden renderer,
missing frames, failed input, or missing capture cannot pass merely because the
DOM and bridge exist. The Retry choice is supplied by the inspector; this does
not certify interaction with the actual native recovery dialog.

The historical #111 observation (visible native window, hidden replacement
document, no animation frames) is distinct from the initial hidden native-window
race repaired by #119. A later passing crash run does not identify the historical
cause. Keep original failures separate from later successful evidence and record
any activation or occlusion interventions explicitly. The probe's regression
executes its renderer expression through hidden/visible transitions, discards
frames from an interrupted visible interval, and verifies listener cleanup;
bounded hidden/no-frame and changed-process failures remain covered.

A controlled Windows comparison reproduced that signature by covering the
application with an owned, loaded, opaque window. Keeping the cover caused the
existing frame deadline to fail, including when the application reported native
focus. Removing only the cover after observing a hidden replacement document
produced a visibility change and two frames on that same renderer PID within the
original deadline. Thus native visibility and focus alone are insufficient
presentation evidence. Run the interactive smoke with the test window
unobscured; a hidden-document timeout now suggests checking occlusion while
remaining a failure. The original incident did not record its occluder, so this
comparison establishes a reproducible presentation condition, not the exact
historical cause. No product recovery behavior or throttling policy was changed.

## Electron automation choice and manual fallback

[Playwright documents Electron automation as experimental](https://playwright.dev/docs/api/class-electron). Its launch also depends on enabled Node inspector arguments, and native dialogs are outside ordinary page control. The browser harness uses Playwright's browser runner; the packaged lane reuses the already accepted Electron inspector so it does not introduce a second Electron launch/control implementation. This choice changes no product API, schema, resource reference, module boundary or migration behavior. If a future Electron upgrade breaks inspector attachment, keep the automated failure and its artifacts; a manual observation must be recorded separately and must not turn a failed automated check green.

For a practical fallback, use the same verified package and a **new absolute temporary profile outside the checkout and installation**. In PowerShell, substitute the real executable path:

```powershell
$smokeProfile = Join-Path ([System.IO.Path]::GetTempPath()) ('AriadneManualSmoke-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $smokeProfile
& 'C:\absolute\package\AriadneDesktopDevelopment.exe' "--user-data-dir=$smokeProfile"
```

Record executable hash, package version, profile path, date and observer. Verify the visible Workspace; Tab to **A place to begin**, confirm visible focus and Enter navigation; use **Return to Workspace** and verify focus returns to the sample link. Tab to **Help**, Enter to the menu and **Keyboard guide**, check Tab/Shift+Tab stay in the dialog, then Escape returns focus to Help. Open **Open recovery example**, Tab to **Retry**, Enter and verify **Back on track** with the same item route. Close the window and confirm its owned process exits. Capture screenshots of focus, the dialog, recovery and any failure. Preserve the synthetic profile and diagnostics; never select existing personal content or the reserved `AriadneDevelopment` controller directory.
