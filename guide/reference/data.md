# Where your data lives

Ariadne keeps your workspace on your own computer. It has no account or cloud of its own and sends no usage data. Things only leave your computer when you use a feature that talks to someone else, such as asking the assistant, reading mail or loading a calendar (see [What leaves your computer](#what-leaves-your-computer)).

## Your workspace

Your pages, tasks, projects, conversations with the assistant, agent runs, mail list, calendar events and browser history and bookmarks are all in **one file**: `workspace.sqlite` in the `.ariadne` folder in your home folder (`%USERPROFILE%\.ariadne` on Windows). Files you put in pages, such as images, PDFs and recordings, are inside that file too, up to 25 MB each.

| What                                                                                                 | Where                                                                                                                |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Your workspace, files in pages included                                                              | `.ariadne/workspace.sqlite`                                                                                          |
| The token agents use to connect over MCP                                                             | `.ariadne/mcp-token`                                                                                                 |
| The model for search by meaning, downloaded once                                                     | `.ariadne/models/`                                                                                                   |
| Working copies for queued agent runs                                                                 | `.ariadne/worktrees/`                                                                                                |
| The diagnostics log of the last week, without secrets or your text                                   | `.ariadne/logs/`                                                                                                     |
| The index for searching inside your linked folders, one file per folder, not backed up               | `.ariadne/folder-index/`, switched off per folder in [Settings › Data › Folder search](/settings/data#folder-search) |
| Your workspace as it was before each of the last three restores                                      | `.ariadne/before-restore/`, older copies deleted at the next start                                                   |
| Window size and place, theme, quick capture shortcut, view settings such as task filters and columns | the app's own folder (`%APPDATA%\Ariadne` on Windows)                                                                |
| Browser profiles with their sign-ins and cookies, and zoom per site                                  | the app's own folder                                                                                                 |
| Your mail password or Microsoft sign-in, encrypted by your operating system                          | the app's own folder                                                                                                 |
| Daily backups                                                                                        | the folder you chose in [Settings › Data › Backups](/settings/data)                                                  |

## What Ariadne keeps

- **Pages** keep up to 100 earlier versions each, saved when you pause typing for a minute and before the assistant or an agent changes the page. Deleted pages stay in the trash for 30 days.
- **Files in pages** stay in the workspace after you remove them from every page. Once no page (in the trash too), saved version, task or conversation uses a file, it shows up in the [File archive](/use/pages#file-archive), where you can put it back or delete it for good. Ariadne never deletes a file on its own. A file you delete for good is gone from the workspace, but backups made before that still hold it until they are replaced.
- **Tasks** you delete stay in the trash for 30 days, with their subtasks, description, labels, fields, blocking links and time entries.
- **Conversations** with the assistant stay until you delete them, with a record of each change an answer made so you can undo it.
- **Agent runs** keep what the agent did and which files it changed. Runs can't be deleted yet.
- **Mail**: the newest 500 messages in your inbox, as sender, subject and date, with the assistant's summary and any reply you started, and the new mail you, the assistant or an agent wrote and haven't sent yet. A message's text is fetched from your mail server when you open it and not kept.
- **Calendars**: each calendar's link, and its events from about four months back to a year ahead, so the calendar works offline.
- **Browser**: your bookmarks, and 90 days of history for each profile, are in your workspace (pages agents open are never added). Each profile keeps its own sign-ins and cookies in the app's own folder. Ariadne doesn't reopen your tabs.

## Passwords and sign-ins

- Your **mail password** or Microsoft sign-in is encrypted by your operating system and never goes into the workspace or a backup.
- Your **backup passphrase** is encrypted by your operating system in the app's own folder and never goes into the workspace or a backup.
- Ariadne never stores an **AI key**. The assistant and agent runs use Claude Code, Codex, Gemini CLI, Antigravity CLI or Copilot CLI as you signed in to them yourself, and each keeps its own sign-in in its own place.
- **Calendar links** are kept in the workspace, because each one reads a calendar for anyone who has it. They stay on this computer and are left out of backups.
- **Agents in the browser** use a profile of their own, which starts signed out of every site, unless you pick one of your profiles under **Agents browse in** in [Settings › Browser](/settings/apps#browser).

## Backups

A backup is a copy of `workspace.sqlite`, made once a day in the folder you chose; the newest seven are kept. It holds everything in your workspace except calendar links. It doesn't hold anything from the app's own folder: your window and view settings, browser profiles and your mail sign-in. Backups are plain files unless you [encrypt them with a passphrase](/use/backups#encrypt-backups-with-a-passphrase); a plain backup can be read by anyone who can open the folder. See [Backups and restore](/use/backups).

## What leaves your computer

- **The assistant and agent runs**: your question, your Memory page (and the project's) and the pages and tasks the answer reads go to the AI company of the tool you picked (Anthropic, OpenAI or Google), through that tool. Mail summaries send the message's text; a reply draft also sends your Memory page and related bits of your workspace. An agent run sends the project's instructions and Memory pages and what the agent reads in its folder. A local model server keeps it all on your computer.
- **Mail**: Ariadne talks to your mail server, and to Microsoft's sign-in page for an Outlook account.
- **Calendars**: Ariadne loads each calendar's link every half hour.
- **Links**: a link card loads the page you pasted to show its title and picture. Browser tabs and web embeds load sites as any browser does.
- **GitHub**: Ariadne looks for new versions there. Accepting an agent run as a pull request, and a task's links to pull requests, use GitHub through `gh`.
- **Browser search**: text you type in the address bar that isn't an address goes to DuckDuckGo.
- **Agents you connect over MCP** send what they read from your workspace to their own AI company.
- **Search by meaning** downloads its model from Hugging Face once.

## Remove everything

1. Quit Ariadne and uninstall it.
2. Delete the `.ariadne` folder in your home folder.
3. Delete the app's own folder: `%APPDATA%\Ariadne` on Windows, `~/Library/Application Support/Ariadne` on macOS, `~/.config/Ariadne` on Linux. On Windows, also delete `ariadne-host`, `ariadne-rollback` and the updater's folder in `%LOCALAPPDATA%`.
4. Delete your backup folder if you no longer want the backups.

## The host

A background service, the host, owns your data, AI calls and agent runs. The window is a client of it, which is why agent runs keep going when you close the window. Only programs on this computer can reach it, and agents need the MCP token.

The full technical map, table by table, is in [How Ariadne stores data](https://github.com/thomasmuys/ariadne/blob/main/docs/data.md).
