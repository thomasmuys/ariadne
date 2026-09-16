# Architecture guide

[FOUNDATION.md](FOUNDATION.md) owns durable invariants and module boundaries. Focused guides describe accepted implementation and feasibility limits; their original issue observations do not prove later product work is finished.

| Area                                        | Guide                                       |
| ------------------------------------------- | ------------------------------------------- |
| Compiler environments and imports           | [TypeScript](TYPESCRIPT.md)                 |
| Renderer assets and development             | [Vite](VITE.md)                             |
| Navigation and loading/recovery             | [React](REACT.md)                           |
| Desktop isolation, origin and preload       | [Electron](ELECTRON.md)                     |
| Interaction and tokens                      | [UI foundation](UI-FOUNDATION.md)           |
| Session editor and incoming revisions       | [Editor](EDITOR.md)                         |
| Database feasibility and type boundary      | [Native SQLite](NATIVE-SQLITE.md)           |
| Forge/Squirrel distribution                 | [Windows installer](WINDOWS-INSTALLER.md)   |
| Application and personal content separation | [Personal data](PERSONAL-DATA.md)           |
| Main-owned background worker                | [Background service](BACKGROUND-SERVICE.md) |

See [quality](../quality/README.md) for checks and dated evidence. Keep significant decisions with the owning guide; cross-module decisions belong in the foundation or a short linked ADR. Follow the current [development process](../automation/OPERATING-MODEL.md) for integration.
