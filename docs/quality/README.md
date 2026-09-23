# Quality guide

Use [QUALITY.md](QUALITY.md) for commands, boundaries, coverage and ownership; [CI.md](CI.md) for hosted checks and diagnostics; [SMOKE.md](SMOKE.md) for browser and packaged checks; [ACCESSIBILITY.md](ACCESSIBILITY.md) for the screen checklist; [SQLITE-FIXTURES.md](SQLITE-FIXTURES.md) for temporary database fixtures and failure handling.

## Dated evidence

These records retain original observations, failures and limitations. Historical test counts and then-future issues are not live status. Reuse evidence only when its source/artifact binding still applies.

| Slice                      | Record                                                         |
| -------------------------- | -------------------------------------------------------------- |
| Quality foundation         | [EVIDENCE.md](EVIDENCE.md)                                     |
| Desktop runtime            | [ELECTRON-EVIDENCE.md](ELECTRON-EVIDENCE.md)                   |
| Session editor             | [EDITOR-EVIDENCE.md](EDITOR-EVIDENCE.md)                       |
| Native database            | [NATIVE-SQLITE-EVIDENCE.md](NATIVE-SQLITE-EVIDENCE.md)         |
| Installer/replacement      | [WINDOWS-INSTALLER-EVIDENCE.md](WINDOWS-INSTALLER-EVIDENCE.md) |
| Browser and packaged smoke | [SMOKE-EVIDENCE.md](SMOKE-EVIDENCE.md)                         |

Current integration follows the single independent review and live-check requirements in the [operating model](../automation/OPERATING-MODEL.md). Evidence is not approval; failed required checks remain failed.
