# Windows installer

Issue [#10](https://github.com/thomasmuys/ariadne/issues/10), catalogue **213**.

## Build and exercise

Use Windows x64, Node **24.19.0** and npm **12.0.2**:

```text
npm ci --ignore-scripts
npm run desktop:install
npm run quality
npm run package:windows
npm run test:installer -- C:/absolute/new/evidence-directory
```

`package:windows` rebuilds the checked application and runs the pinned Electron Forge **7.11.2** Squirrel.Windows maker. Its default output is `out/make/squirrel.windows/x64/AriadneDesktopDevelopment-0.0.0-Setup.exe`, alongside the full NuGet package and RELEASES metadata. This is an unsigned per-user installer and needs no admin installation. Windows may display unknown-publisher or SmartScreen warnings; no certificate, signing service, auto-update feed or trust bypass is configured. Local execution evidence does not establish reputation or public distribution readiness.

`.npmrc` disables dependency lifecycle scripts and saves exact versions by default; `package-lock.json` locks the complete graph and integrity hashes. `desktop:install` remains the only explicit package lifecycle action and installs only the pinned Electron binary. The separate `test:installer` expects a checked build and builds two disposable installer versions. It does not rebuild TypeScript or silently substitute for `quality`.

Forge's rebuild dependency requires the official Electron fork of node-gyp at commit `06b29aafb7708acef8b3669835c8a7857ebc92d2`. npm 12 disables Git dependencies by default. The exact same Git source is declared explicitly as a root development dependency and `.npmrc` uses `allow-git=root`, preserving ordinary `npm ci --ignore-scripts`. This mode permits declared root/workspace Git dependencies; it is not a URL allowlist. The dependency-policy tests separately pin the reviewed origin/full commit, require exactly that Git entry in the lock, and exercise npm's rejection of a non-root Git edge even when locked and cached. Lock construction initially used one explicit command-level `--allow-git=all` to inspect the upstream graph; no global or project-wide `all` allowance is retained.

npm's Git fetcher does not enforce npm SRI for Git dependencies, even when the lock records an integrity field. The immutable commit and recorded fetched-file hashes provide provenance evidence, not a claim of registry-style integrity enforcement. This build-only dependency is excluded from the packaged application and not executed to rebuild native modules. Its adoption requires the existing independent control review and coordinator decision; these settings cannot authorize themselves.

## ADR: Forge packaging and retained user data

**Context.** The existing Vite output and tested better-sqlite3 Node-API artifact must survive real Windows installation and replacement. Installer replacement can remove its application directory. User data cannot live there.

**Decision.** Keep Vite as the sole renderer/main/preload compiler. Forge packages those built files, the native probe migration fixtures, and the explicitly allowed runtime dependency trees. ASAR contains application files; `**/*.node` is unpacked into `app.asar.unpacked`. The post-package hook compares the Windows better-sqlite3 **13.0.3** prebuild SHA-256 with the integrity-locked input. Forge rebuild configuration supplies `onlyModules: []`; no native dependency is rebuilt and no arbitrary dependency lifecycle script is enabled. Real installed execution also records the native library actually loaded and its hash.

The maker uses a stable application identity and executable name. Forge readPackageJson changes its in-memory and staged package metadata, including maker artifact names, while leaving source metadata untouched. Ordinary development distribution uses `AriadneDesktopDevelopment`, installing into `%LOCALAPPDATA%/AriadneDesktopDevelopment`, separate from controller state under `%LOCALAPPDATA%/AriadneDevelopment`. The old `AriadneDevelopment` installer identity is reserved and rejected, including explicit overrides: Squirrel replacement can delete that identity's entire installation root. Never run an old installer with that reserved name; this change does not migrate or clean up any old destination. The proof accepts only a random `AriadneInstallerProof` identity and holds it constant across **0.0.1** and **0.0.2**. The proof refuses a preexisting install destination immediately before initial Setup execution. Before replacement it checks the owned installed executable and updater hashes. It never discovers or replaces another installation.

Squirrel install, updated, uninstall and obsolete callbacks finish before windows or native probes run. Install/update create the executable shortcut; uninstall removes it; obsolete exits immediately. Callback failure is an unsuccessful process exit. Normal startup preserves the existing sandboxed application origin and metadata-only preload contract.

The proof stores a disposable SQLite database and a synthetic immutable resource outside the installation, in its explicitly selected external profile. It uses the existing fixed native probe through the installed executable, launches and closes the real visible application twice per version, verifies the same profile and actual packaged runtime version, installs a second full Setup, and verifies the retained SQLite bytes, record identity, integrity check and resource hash. It then uninstalls its own identity and verifies external data retention. This proves local installer replacement, not automatic updates or the future product content/resource schema. The underlying Drizzle **0.45.2** adapter's upstream inference limitation remains unchanged; see [native feasibility](NATIVE-SQLITE.md).

**Alternatives.** Replacing Vite with a Forge compiler plugin adds an unnecessary build migration. Rebuilding a tested Node-API binary introduces another compiler/download path. Keeping data under `app-*` would lose it during replacement. A portable executable alone cannot prove installation.

**Consequences and migration path.** No user schema or public service contract changes. No Life Atlas data is opened or migrated. Signing, automatic updates, production storage ownership (#14/#16), migration recovery UX (#17), and CI integration (#13) retain their separate scopes. Production release identity must remain stable once real installations exist. Installer evidence is external and retained on failure, including the owned identity/path needed for diagnosis; no automatic recursive cleanup hides failed artifacts.

## Evidence and limitations

`candidate.json` records Git head/tree/status, lock hash, host runtime, install identity and native input hash. Each maker/Setup/native process has bounded execution and a retained process report; each window launch has a log and screenshot. Artifact manifests hash every generated distribution file. `result.json` records a pass only after every assertion succeeds; failure preserves all earlier observations. A loopback inspector is supplied by the harness solely to control its owned installed process; the application has no testing IPC bridge or normal inspector listener.

Runtime results and retained failures are recorded in [installer evidence](../quality/WINDOWS-INSTALLER-EVIDENCE.md). #13 adds mandatory Forge make and smoke of its unpacked application to the existing Windows quality job; see [CI checks and diagnostics](../quality/CI.md). The separate full installation/replacement proof is not repeated in PR CI. Neither runtime evidence nor successful CI authorizes merging without the coordinator's exact-candidate checks.

## Sources

[Forge makers](https://www.electronforge.io/config/makers/squirrel.windows), [Forge configuration](https://www.electronforge.io/config/configuration), [Electron ASAR native unpacking](https://www.electronjs.org/docs/latest/tutorial/asar-archives), and the pinned upstream sources referenced in the review evidence describe the mechanisms; observed installed execution is the compatibility evidence.

### Shipped installer tool preparation

The locked electron-winstaller **5.4.4** package ships architecture-specific 7-Zip binaries. Its disabled install hook would ordinarily select the host binaries. A checked `preMake` helper instead copies the shipped vendor tree into the disposable Forge output, selects the supplied x64 executable/DLL under the required names, and compares every tool hash with the original package files. The maker's supported `vendorDirectory` points to that copy. Repeated makes preserve and tolerate only the regular root-level `Squirrel-Releasify.log` generated by Squirrel; all binaries and every other output remain checked. This performs no lifecycle execution, download, compilation or modification of `node_modules`. Unsupported hosts, missing files, symlinks and differing existing tool output fail; failed output remains for diagnosis. Tests exercise valid selection/reuse with the generated log and refusal to overwrite modified tools or admit unrelated output.
