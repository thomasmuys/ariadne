# Where your data lives

Ariadne keeps your workspace on your own computer. Nothing is stored in the cloud unless you send it there, for example by asking an AI provider a question.

| What                                                               | Where                                                                  |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| Your workspace: pages, tasks, projects, conversations, attachments | `~/.ariadne` (`%USERPROFILE%\.ariadne` on Windows), as one SQLite file |
| The token agents use to connect over MCP                           | `~/.ariadne/mcp-token`                                                 |
| The data from before a restore                                     | `~/.ariadne/before-restore/`                                           |
| Window layout, filters and table columns                           | the app's own folder (`%APPDATA%\Ariadne` on Windows)                  |
| Daily backups                                                      | the folder you chose in [Settings › Data › Backups](/settings/data)    |

AI provider keys are kept in your workspace on this computer and only sent to the provider they belong to. Mail passwords and Microsoft sign-ins are encrypted with your operating system's key store and only sent to your mail server.

## The host

A background service, the host, owns your data, AI calls and agent runs. The window is a client of it, which is why agent runs keep going when you close the window. Only programs on this computer can reach it, and agents need the MCP token.
