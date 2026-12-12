# Search and commands

Press **Ctrl+K**, or choose **Search** in the sidebar, from anywhere in Ariadne, including over a web page.

## Before you type

Search opens on two short lists, so you can often press Enter right away:

- **Recent** has up to eight pages, tasks, conversations, mail messages and agent runs you opened lately, newest first, the same ones as Recent in the sidebar. A message is marked **Mail** and opens in Mail; a run is marked **Run** and opens in Agent runs. The one you are looking at is left out, so Enter takes you back to the one before. Pages you edited lately fill the list when you haven't opened many yet.
- **Suggested** has a few actions for where you are, with their keys: on a page, **Ask the assistant about this page** and **New task in** the chosen project; in Mail, **New mail**; in Runs, **Start an agent run**; and **Open Today** and **New page** everywhere.

Use ↑ and ↓ to move and Enter to open or run. Start typing to search instead.

![Search over a page with recent agent runs and pages above the suggested commands](/shots/search-start.png)

## Search

Type words to find pages by their title and text (a [database](/use/databases) row by its properties' words too), chat conversations by their title and what was said in them (marked **Chat**, opening in the [Assistant](/use/assistant#find-a-past-conversation) at the message that matched), and up to five tasks by their title, description or comments, open ones first and title matches before the rest; matches are highlighted. Each word you type finds words that start with it, accents or not: `plan` finds **Planning** and `cafe` finds **Café**. When those are few, pages and tasks with your word inside a longer word, or with one typo, follow them: `lan` finds **Planning**, and `lanturn` finds **Lantern**. Typos count in words of five letters or more, and not in the first letter; numbers must be typed as they are. The words that matched are highlighted in titles too. [Agent runs](/use/agent-runs#find-runs) show too, marked **Run**, found by their prompts, your replies and what the agent wrote, and open in Agent runs. Messages in your inbox show too, marked **Mail**, found by subject, sender and the text Ariadne has read of them, and open in [Mail](/use/mail#read). Tabs open in this window's [Browser](/use/browser#find-a-tab-and-mute-it) show too, found by their title or address and marked **Tab**, before the sites; Enter switches to the tab. Sites from the browser's bookmarks and history show after them, marked **Bookmark** or **Visited**, and open in a [browser](/use/browser#bookmarks-and-history) tab; a site that an open tab already shows is listed once, as its tab. Type a task key such as `T-12` to jump straight to it. Use ↑ and ↓ to move and Enter to open. Pages and tasks of [archived projects](/start/projects#archive-a-finished-project) don't show; restore the project to find them here again.

![Search for lanturn, with a typo: two tasks and a page with Lantern in their titles, the word highlighted](/shots/search-words.png)

When a project is chosen in the sidebar and it has linked folders, lines inside their files show too, after pages and tasks and marked **In files**: the file's name and line number (`Director.cs:42`), then the line with your words highlighted. Type at least three letters; parts of words count, so `wave` finds `SpawnWave`. You see one line from each of up to five files, and Enter opens the file in its app. For more lines, search from the project's [Files](/start/projects#files) instead. Nothing shows from files when **All projects** is chosen.

Search also works **by meaning**: a page about "the director sends bigger waves of monsters" shows up, marked **Related**, when you search for "enemy spawning", even across languages. The first start downloads the model for this (about 120 MB) in the background. After each start, Ariadne waits a few seconds before it loads the model, so the window is ready first, and then reads again only the pages and tasks that changed since it last looked; until then, words search works as usual and **Related** results may be missing.

## Find a calendar event

Type words from the title, location or description of an event on a [linked calendar](/use/calendars). Choose **Events** under the box or type `event: review` to see only events. The day and time appear below each title. Meetings in progress and upcoming events come first, followed by past events, newest first. A repeating meeting appears once, at its next matching date or its last match if none are coming up.

Press **Enter** to see the details in [Calendar](/use/calendar) on that day. If the event has a call link, choose **Join** or press **Alt+Enter** to open it directly.

![Search narrowed to Events with times, places and the Join action](/shots/search-events.png)

## Narrow a search

Every search lists a mix of everything. To keep to one kind, one project or a span of days, pick a chip under the box or type a filter in it:

| Type                                                                  | To find only                                                                                                 |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `page:`, `task:`, `mail:`, `chat:`, `run:`, `file:`, `tab:` or `web:` | Pages, tasks, messages, conversations, agent runs, lines in files, open tabs, or bookmarks and visited sites |
| `event:`                                                              | Calendar events, with `after:` and `before:` applied to the start of each occurrence                         |
| `#` and a project's name, such as `#Cave Game`                        | That project's pages, tasks and runs, and lines in its files                                                 |
| `after:` and a day, such as `after:monday`                            | What last changed (or arrived, was visited or started) on that day or later                                  |
| `before:` and a day, such as `before:1 dec`                           | What last changed before that day                                                                            |

![Search narrowed to the Cave Game project with a #Cave Game chip under the box, the kinds offered beside it, and the project's runs listed](/shots/search-filters.png)

A filter turns into a chip under the box as soon as it is complete, so `page: plan` leaves `plan` in the box and shows a **Pages** chip. While you type `#`, matching projects show under the box; press **Tab** to take the first. After `after:` or `before:`, **Today**, **Yesterday**, **This week**, **Last week**, **This month** and **Last month** show the same way. Days take the words a new task takes for its due date, looking back instead of ahead: `today`, `yesterday`, a weekday (the last one, today included), `last week`, `this month`, `3 days ago`, `2w`, `14 dec` (the last 14 December) or `2026-12-14`. A chip says the day it starts from, such as **From 7 Dec**.

When search is narrowed to one kind, it lists up to 50 results instead of five, so `task:` alone lists your 50 most recently changed tasks, open ones first, `tab:` alone lists every tab open in the window, and `#Cave Game after:monday` lists what changed in that project this week. A project or a date filter alone lists up to 20 tasks instead of five. Commands don't show in a narrowed search.

To take a filter off, click its chip, or press **Backspace** at the start of the box to take off the last one. **Ctrl+Z** (**Cmd+Z** on a Mac) puts it back. Each time you open search it starts without filters.

Mail, events, chats, open tabs and sites belong to no project, so a project filter leaves them out. Lines in files and open tabs have no date, so a date filter leaves them out; `file:` searches the project you name with `#`, or else the project chosen in the sidebar.

## Commands

Type `>` to list every command, such as **New task**, **Open Today**, **Switch to dark theme**, **Switch to project** followed by a project's name, or **Open Settings: Backups**. Commands that have a key show it. While a tab in the Browser plays sound, **Mute tab** followed by its title mutes it from anywhere, and a muted tab offers **Unmute tab**. Type `mute site` to find **Mute this site** or **Unmute this site** for the [current tab](/use/browser#find-a-tab-and-mute-it). Settings sections can be reached this way too: `> backups` opens **Settings › Data › Backups**.
