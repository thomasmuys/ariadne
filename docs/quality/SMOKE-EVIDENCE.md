# Smoke foundation evidence

Issue **#12**, catalogue **212**, observed on Windows x64 on 15 September 2026. Reproduction and the manual fallback are in [SMOKE.md](SMOKE.md). Source starts from accepted base `3af1455668f760048a182ffe1919684b0d928ca2`; the issue task retains final source hashes, complete command reports and artifact bindings outside Git. A review must bind the final candidate, not infer approval from this implementation record.

## Observed runtime behavior

- Browser: locked Playwright Test **1.63.0**, Chromium **153.0.8010.12**, real production Vite preview. The single smoke test passed, exercising native keyboard input through the sample route, return focus, Help dialog, Escape and Retry. Browser console/request error observations were empty. A retained Workspace screenshot was inspected and shows the visible sample-link focus outline.
- Package: actual Forge **7.11.2** unpacked Windows package, version **0.0.0**, Electron **44.3.0**, Chromium **152.0.7977.78**. The smoke observed `app.isPackaged`, exact executable/version/profile, visible window, the same four completed journey stages, all required screenshots and normal window close with exit code zero. The retained Keyboard guide screenshot was inspected and shows the complete dialog and Close focus outline. This command did not install or replace an application.
- Both packages used the accepted application build. SHA-256 comparison established that every `dist` file extracted from the Forge ASAR matched the final checked build; the browser's observed renderer manifest matched that same build. Synthetic desktop profiles were newly created outside the source and installation trees. Owned app/browser processes and the preview listener were absent after completion.

## Failure demonstrations

The required `npm run quality` completed successfully: strict build, formatting, lint, import boundaries, **244/244** covered tests, **65/65** negative-gate tests and published-plan validation. Coverage policy and existing thresholds were unchanged. Final evidence-document additions received a separate formatting check. Hosted CI and independent review remain required before integration.

- A temporary mutation of the **built** HTML made its local asset URLs nonexistent. The real browser smoke returned nonzero and retained failed screenshot, trace ZIP, error context, request errors and incomplete stages. The original HTML bytes were restored in `finally`; the subsequent manifest comparison verified restoration. The failure remains a failed observation, separate from the successful run.
- The real package was launched with a deliberately wrong expected version. The smoke returned nonzero and retained the original version assertion, failure PNG, log and lifecycle trace. Cleanup recorded the owned process exiting with code zero; cleanup did not turn the failed assertion into a passed result.
- Regression tests cover missing executable diagnostics, runtime mismatch plus simultaneous cleanup failure, unreachable Tab targets, transient renderer state and permanent transport failure. Browser screenshots/traces are runtime evidence and are not included in Vitest coverage percentages.
- An initial sandboxed build reached Vite and failed when esbuild could not enumerate a parent directory. The unchanged build passed with the ordinary authorized elevated execution used for Windows validation. The overwritten command log is explicitly documented as an environment attempt in the retained task evidence; the original tool response remains in the task transcript.

## Limits

The host was an existing development Windows machine, not a pristine VM. These are synthetic, read-only examples; future content, editing, storage and migration features need their own meaningful smoke scenarios. Full installer replacement/native persistence and renderer crash/security proofs retain their separate commands and earlier evidence. Electron automation still depends on the accepted test-only inspector. No product bridge, permission, source module, data schema or migration changed. No failure was converted to a pass and no required gate was weakened. CI integration remains #13; runtime evidence cannot authorize integration.
