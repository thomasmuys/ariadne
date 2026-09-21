# Personal data location

Issue [#14](https://github.com/thomasmuys/ariadne/issues/14), catalogue **166**.

## ADR: one per-user root, independent of application files

**Context.** Application Git history contains code and synthetic fixtures. User content needs a stable location across fresh checkouts, builds, installation replacement and relaunch. The accepted [Windows installer](WINDOWS-INSTALLER.md) can replace its installation directory and already preserves external data. Its installer identity must not choose the content location.

**Decision.** Ordinary desktop startup uses Electron's per-user `appData` directory plus the fixed name `Ariadne`. On Windows this is `%APPDATA%/Ariadne`, normally the user's `AppData/Roaming/Ariadne`. The folder name is independent of package name, installed version, executable name, source checkout and current working directory. Windows is the validated desktop target. Electron's platform `appData` mapping also supplies the base on other hosts; this change does not certify their desktop distribution.

The main-process composition root calls `configurePersonalData` before Electron readiness, sessions or windows. Its internal `PersonalDataPaths` value separates the following directories:

| Directory      | Ownership and retention                                                                                                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `database/`    | Future canonical SQLite databases and adjacent journals/WAL files. Startup creates no database or schema.                                                                                                     |
| `resources/`   | Future managed immutable originals retained by current content and durable history. No import, deletion or resource resolver is added here.                                                                   |
| `cache/`       | Rebuildable derived data only. Chromium session files use `cache/session/`; deleting cache while the app is closed must never delete originals or canonical databases. No automatic cleanup runs.             |
| `logs/`        | Application diagnostics location; Electron crash dumps use `logs/crashes/`. No application logger or crash uploader is enabled. Never log content or credentials.                                             |
| `credentials/` | Reserved local credential storage boundary, separate from content and diagnostics. Empty today. Future authentication owns secure storage; a directory does not provide encryption or an OS credential vault. |

Electron's `userData` points to the root, `sessionData` to `cache/session`, logs to `logs`, and `crashDumps` to `logs/crashes`. Electron may maintain its own runtime preferences at the root. The application session remains in memory with HTTP cache disabled; this layout does not grant the renderer filesystem access or make browser storage a content database. The initial #14 scope retained the metadata-only preload contract; #40 adds the narrow appearance methods described below.

Startup adds missing directories and preserves existing files. New directories request owner-only mode on platforms that support it; Windows uses the user's inherited filesystem permissions. An occupied file, unavailable directory or invalid location fails startup with a native explanatory dialog and unsuccessful exit. The underlying filesystem exception and private path are not printed. There is no fallback to the checkout, database reset, automatic repair, migration, cleanup or alternate empty workspace. Restore access and reopen the application to retry. A failed initialization can leave newly created empty directories; it never removes existing content.

The existing local executable `--user-data-dir=<absolute directory>` override remains available for deliberate isolated profiles and runtime tests. It selects the complete layout, not just Chromium preferences. Empty or relative overrides fail. The selected root must be disjoint from the running checkout/application bundle, executable directory and packaged installation parent. Existing filesystem ancestors are resolved to detect aliases into those directories. Category symlinks/junctions are rejected so cache cannot alias retained resources. These are startup checks, not a security boundary against another same-user process changing the filesystem concurrently. An operator must keep explicitly selected profiles outside other source checkouts and installation destinations too; Ariadne does not inventory the user's disk.

Squirrel lifecycle callbacks and the explicitly invoked native feasibility probe retain their accepted early-exit behavior and do not initialize the product profile. The native probe's synthetic database format and directory remain separate from this product layout. Runtime harnesses must use unique external temporary profiles, never actual personal data.

**Alternatives.** Checkout-relative data would tie content to source operations. Installation-relative data would be vulnerable to application replacement. Electron's package-derived default identity could change when Forge supplies installer names. Separate independently configurable roots would add recovery and configuration decisions before a feature needs them. The fixed per-user root with distinct categories is sufficient for this issue.

**Consequences and migration path.** A fresh Git checkout has application code, packaged synthetic examples and migration test fixtures; it has no personal content. Real databases, resources, logs, credentials and controller receipts must never be added to Git or packaged as application assets. Application feature modules will consume paths through their infrastructure at the desktop composition root; domain rules and renderer contracts remain path-free. The existing package allowlist remains unchanged.

This establishes a directory contract, not a supported user document/database schema. Future storage (#16), migrations (#17), managed resources and authentication must implement their own transactions, retention, revision checks and safe upgrade behavior. Before changing this root or layout, add an explicit verified migration that preserves the old data and handles failure; never silently rename, merge or discard existing stores. No Life Atlas data is opened, moved or deleted. Electron may reuse its existing preferences at the selected root; profiles at other locations remain untouched. In particular, `%LOCALAPPDATA%/AriadneDevelopment/controller` remains operational state outside this product root and repository, and `%LOCALAPPDATA%/AriadneDesktopDevelopment` remains the installer destination.

## Verification

`tests/personal-data.test.ts` exercises stable identity across application locations, empty initialization, synthetic data and credential retention after relaunch/cache recreation, explicit external profiles, invalid overrides, real filesystem failures, checkout/install exclusion and filesystem aliases. It runs in the existing quality/coverage command without changing thresholds.

Real desktop validation uses disposable external profiles and checked bundles, inspects Electron's configured paths and existing metadata-only bridge, and verifies relaunch preserves synthetic sentinels. It does not certify production persistence, encryption, migration or installer replacement; the accepted #10 installation evidence continues to cover its original artifact.

Presentation preferences now use a versioned `appearance.json` at the personal root (see [UI foundation](UI-FOUNDATION.md)). This file survives cache recreation and checkout/installation replacement; it contains no content or credentials. A narrow validated appearance bridge supplements bootstrap metadata. Malformed/unsupported preferences are preserved on explicit reset as uniquely named recovery files. No new category or database schema is introduced.
