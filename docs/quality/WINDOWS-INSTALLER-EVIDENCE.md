# Windows installer evidence

Issue **#10**, catalogue **213**. **Real installer runtime acceptance passed.** Full quality on the final changed source, current hosted CI and fresh independent implementation/control reviews remain required before integration.

## Completed Windows runtime proof

The external `installer-run-1` receipts establish both real Forge/Squirrel installers and initial silent Setup into a previously absent random installation identity. The initial application profile was newly created and contained only synthetic fixtures. After retained failures and a startup-readiness repair, `installer-repair-1/result.json` records the completed continuation at source head `40846876a01199bcd0c8cafc76c9e9bb95ee34c3`.

The continuation verified the original initial-install receipt, complete artifact hashes for both versions, installed executable/ASAR/native/updater hashes, unchanged application source/build, and its frozen repaired harness before using that explicitly owned installation. Earlier failed attempts remain failed; they were not relabeled or deleted. This combines a genuine fresh installation with a verified continuation using the same retained artifacts/profile.

| Observed behavior                                                                                                                             | Evidence                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Forge 7.11.2 generated both actual Setup executables, full packages and RELEASES metadata                                                     | `installer-run-1/artifacts-0.0.1.json`, `artifacts-0.0.2.json` and maker process reports                               |
| Initial real Setup installed version 0.0.1; exact owned registration was observed                                                             | `installer-run-1/install-0.0.1-process.json`, `registration-observations.json`                                         |
| Both versions launched and relaunched visibly with Workspace, the typed preload response and the expected packaged executable/version/profile | `installer-repair-1/result.json`, four `window-*-trace.json` files                                                     |
| Every window captured a PNG and exited naturally before cleanup                                                                               | Four `window-*.png` files; close times were 5,219 / 2,928 / 1,198 / 4,343 ms, all within the unchanged 10-second bound |
| Real version 0.0.2 Setup replaced version 0.0.1 and registration changed to 0.0.2                                                             | `installer-repair-1/replace-0.0.2-process.json`, `registry-0.0.2-process.json`                                         |
| Installed native execution reopened the same SQLite fixture before and after replacement                                                      | `native-0.0.1-2.json`, `native-0.0.2-3.json`, `native-0.0.2-4.json`                                                    |
| The complete SQLite file and synthetic resource hashes survived replacement and owned uninstall                                               | `installer-repair-1/result.json`, `uninstall-process.json`, `registry-uninstalled-process.json`                        |
| Uninstall removed registration, and no owned application/installer processes remained                                                         | `installer-repair-1/owned-process-closure.json`                                                                        |

All four 1659×1145 screenshots are byte-identical (`332e404a14a6d341812f55be140587cfe93e4960e393b22b235a992199c5d79b`); inspection shows the Workspace screen with its navigation, heading and sample links. The process traces record actual lifecycle events, clean inspector socket closure, direct exit code 0 and cleanup occurring after natural exit. Forced cleanup never counts as acceptance.

The installed native prebuild SHA-256 is `e21e5efd71fba66578e95b62554d9028064a80dafd7221bf8a8ef155de8d240a`. SQLite reported version 3.53.4, schema version 1, integrity `ok`, and the retained `native-feasibility` row. Retained database SHA-256: `bda5d6119637d66905727366b2ba780dc5ed6606b19df9583ba775c52a0c6577`; synthetic resource SHA-256: `22bbcc84241aeab8362fece9e2be2138b95c25c435e905b6abe473c745ba6a80`.

## Source validation and retained failures

- Ordinary clean `npm ci --ignore-scripts` and the explicit pinned Electron installation passed with host Node 24.19.0/npm 12.0.2. Installed Electron 44.3.0 reports its bundled Node 24.20.0.
- Installed Forge/rebuild sources and fetched tooling hashes are retained in `implementation/installed-source-verification.txt` and `installed-tooling-hashes.json`. The exact immutable root Git dependency and npm rejection of a non-root locked/cached Git edge are recorded separately. npm Git SRI is not enforced; see the architecture document for the precise limitation.
- The initial fixed source passed the full quality suite (160 tests and 65 negative-gate tests). Hosted Windows/Ubuntu quality and the aggregate passed for draft checkpoint `7c2ad9c` in run 34972905627. Those runs do not validate the subsequent helper repair.
- The initial close attempt and two continuations failed and remain in `installer-run-1`, `installer-resume-1` and `installer-resume-2`. The hidden-window diagnostic passed shutdown but did not establish visible acceptance.
- `installer-visible-continuation-1` first passed visible/capture/natural close, then failed on relaunch because the inspector attached before `process.mainModule` existed. It stopped before replacement.
- The repair waits only for legitimate module absence. Module and window readiness share the existing 20-second startup deadline; permanent loader/inspector errors and child exit still fail. Renderer/visibility/capture and 10-second close requirements remain intact. Disconnected cleanup no longer sends an inspector evaluation through a closed socket.
- Focused regression passed **7/7**, covering delayed/expired readiness, permanent loader failure, early exit and disconnected/open cleanup. See `implementation/repair-1-focused-readiness-tests.log`. An earlier focused-lint stop/completion race remains classified incomplete, not substituted for final quality.

## Scope and limitations

This is a clean synthetic application profile on an existing Windows x64 development host, **not a pristine Windows installation or VM**. The application identity and profile were isolated from other installations and personal data. The retained SQLite/resource objects are native feasibility fixtures, not the future product schema or resource store. No Life Atlas data was opened or migrated.

The installers are unsigned local development builds. Execution does not establish publisher reputation, signing, public distribution readiness, automatic updates or general migration/recovery behavior. The Drizzle 0.45.2 adapter's upstream inference limitation remains unadopted. See [the reproducible installer procedure and ADR](../architecture/WINDOWS-INSTALLER.md) and [native feasibility](../architecture/NATIVE-SQLITE.md).
