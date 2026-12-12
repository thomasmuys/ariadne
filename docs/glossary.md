# Ariadne language

The words Ariadne's code, UI and reviews share. Name a type, function or label
with the word here; when a new concept appears, add it.

## Pages

**Page**: A document in the page tree: a title, a place among its siblings and
rich content kept as a Yjs document. A page can hold other pages.
_Avoid_: Note (for any page), document, item

**Daily note**: The page for one calendar day, under the top-level Daily notes
page. Made from the user's template titled Daily note, or the starter of that
name.
_Avoid_: Journal, diary

**Template**: A page that New page offers as a starting point (`isTemplate`).
A **starter** is a template that comes with Ariadne.
_Avoid_: Blueprint, preset

**Database**: A page whose subpages are its **rows**, each still an ordinary
page (`isDatabase`). It has **properties** and **views**. A project's tasks are
a built-in database whose rows are tasks. **Turn into database** makes a page
one; **Turn into page** makes it an ordinary page again.
_Avoid_: Table (a table is one way to show a database), collection

**Row**: A page inside a database, or a task in a project's tasks.
_Avoid_: Record, entry, item

**Property**: A named, typed column of a database, such as Stage (a select)
or Due (a date). A project's custom fields are its tasks' properties.
_Avoid_: Attribute, column (a column is how the table shows one)

**Option**: One of the values a select, multi-select or status property
offers, with a colour; a status's options sit in a **group** (To do, In
progress, Complete). Made while picking with **Create**.
_Avoid_: Choice (the word tasks' custom fields still use), tag

**Property block**: A row page's properties and their values under its
title, edited in place; empty ones fold away behind **Show empty
properties**.
_Avoid_: Property panel, metadata

**Front matter**: A row's properties at the top of its Markdown for agents,
one `Name: value` line each between `---` lines. Sending it back sets them.
_Avoid_: Metadata, YAML header

**View**: A saved layout of a database or of tasks, with its filters, sort
and shown properties (once "saved view").
_Avoid_: Saved search, filter

**Database block**: A database shown live inside a page: an **inline
database** (made there with `/database`, a subpage of that page) or a
**linked view** (a view of a database that lives elsewhere, made with
`/linked view`, with filters, sorts and layout of its own). **Turn into page**
makes an inline database a link to its page. Agents read it as
`[Title](ariadne:database?id=…&view=…)`.
_Avoid_: Embedded table, child database

**Filter**: Conditions a view keeps rows by, each a property, an
**operator** (is, contains, before…) and a value, joined with **and** or
**or**, with **groups** of conditions inside, two levels deep.
_Avoid_: Rule

**Calculation**: What a column's footer totals over the rows a view shows:
count, empty, filled, unique, sum, average, median, min, max, range, checked
and their percents.
_Avoid_: Aggregate, summary

**Inbox**: The top-level page quick capture adds notes to. Each project can have its own, which a note naming the project with `#` goes to.
_Avoid_: Scratchpad

**Capture target**: Where a captured note goes: the Inbox, a page picked with `>` (a database gets a new row), or a project's Inbox. The last one is remembered (`ChosenTarget`, `CaptureTarget`).

**Task words**: Words in a new task's text that set its due date, reminder,
project or priority (`tomorrow`, `14:00`, `#Cave Game`, `!high`), shown as
chips under the box and taken out of the title.
_Avoid_: Smart add, natural language

**Page link**: A chip in a page that points to another page. The page it
points to lists the linking page as a **backlink**. A **conversation link**
is the same chip pointing to a conversation, which opens in the Assistant view,
and a **mail link** points to a mail message by its Message-ID and
opens it in the Mail view.
_Avoid_: Reference, wiki link

**Passage**: The sentence around a backlink's link, shown under the linking
page in **Linked from**. An **unlinked mention** is a passage that names a
page's title in plain text, without a page link; **Link** turns it into one.

**File**: Anything put in a page that is not an image: a PDF the page shows
to read, a sound or video clip it plays, or any other file, shown as a card
that **Open** hands to the computer's own app. Its bytes live in the host's
file store; the page's **file block** holds its name and points to it.
_Avoid_: Attachment, upload, asset

**Version**: A saved copy of a page's content in its history, made when a
pause, another author or a restore ends a stretch of edits. Each version
records who made its changes: the user, the AI or an agent.
_Avoid_: Snapshot, revision

**Comment**: A note on a passage of a page. A **comment thread** is the first
comment and its replies; resolving a thread hides it from the page. A
**task comment** is a note on a whole task, shown in its **Activity** with
everything that happened to it; only its author may edit or delete it.
_Avoid_: Annotation, remark

**Trash**: Where a deleted page goes, with the pages inside it, for 30 days.
A page in the trash keeps its content, history and comments, counts as
missing everywhere else, and can be restored or deleted for good.
_Avoid_: Archive, recycle bin

**Favourites** and **Recent**: The sidebar's lists of pages, tasks and
conversations the user starred or opened lately.
_Avoid_: Bookmarks, pins

**Home**: The view Ariadne opens on: tasks overdue and due today, runs that
wait on the user or ended since the last visit, recent pages and
conversations, and a capture box. Today's daily note is a link from it.
_Avoid_: Dashboard, start page, Today (that is the daily note)

**Upcoming**: The view of what is coming: overdue tasks, each of the next
seven days with its events and the tasks due, then the tasks due later by
week. Moving a task there changes its due date, not Today.
_Avoid_: Agenda (that is today's events), planner, schedule

**First-start guide**: The checklist at the top of Home in a new workspace:
create a project, link a folder, sign in to Claude Code, choose an AI
provider and try quick capture. Each step ticks off from the real state, and
the guide stays gone once hidden.
_Avoid_: Onboarding, wizard, tour

**Backup**: A copy of the whole workspace in the folder the user chose, one
per day. A **restore** replaces the workspace with a backup and keeps the data
it replaces in `before-restore`, the last three of them.
_Avoid_: Export, snapshot (in the UI), sync

**Diagnostics**: The log of what went wrong in the host, the app and its
windows over the last week, each **entry** with a time, a level (error,
warning, info), a **source** (`backups`, `runs`, `app`, `window`…), a message
and details, redacted before it is kept. A **slow** entry (its kind) says what
took longer than its budget: a host call, opening a view, long frames while
typing or scrolling. Settings › Diagnostics lists it and agents read it with
`recent_diagnostics`.
_Avoid_: Event log, console, telemetry

**Calendar**: An outside calendar (Outlook, Google, iCloud) the workspace
subscribes to by its ICS link. Its **events** show read-only in the
Calendar view and the task calendar, each calendar in its own colour, and
can be hidden.
_Avoid_: Calendar account, feed (in the UI), subscription

**Calendar view**: The view that shows events and the tasks due by **day**,
**week** or **month** (its **range**). Days and weeks lay timed events out
on a **time grid** under an **all-day row** that holds all-day events,
events of a day or longer, and tasks.
_Avoid_: Agenda (that is today's list on Home), schedule

## Tasks

**Task**: Work to do, with a key, a title, a status (To do, Doing, Done), a
priority, a due date, labels and a description. Shown as a list, board,
table or calendar.
_Avoid_: Issue, ticket, todo

**Saved view**: A named set of task view settings (layout, filters, sort
and table columns), kept per project and shown as a tab above the tasks.
The first tab, **All tasks**, shows the view's own settings.
_Avoid_: Preset, perspective, filter set

**Key**: A task's short handle, such as `T-42`. It never changes.
_Avoid_: Number, task ID (the ID is the UUID)

**Epic**: A task that groups other tasks (`kind: 'epic'`). The deepest chain
is epic, task, subtask.
_Avoid_: Parent task, initiative

**Subtask**: A task whose parent is another task (`kind: 'task'` with
`parentId` set).
_Avoid_: Child task, checklist item

**Blocker**: A task that blocks another (`blockedBy` on the task it
blocks). A task is **blocked** while one of its blockers is not done. A task
cannot block itself, nor a task that blocks it.
_Avoid_: Dependency, prerequisite

**Reminder**: A time to be told about a task (`remindAt` on the task). The
host says when one is due, the desktop app takes it and shows a desktop
notification that opens the task. It fires once and then clears.
_Avoid_: Alarm, alert, notification (that is how it shows)

**Repeat**: How a task comes back once done (`repeat` on the task: daily,
every weekday, weekly on some days, monthly, or every few days, counted from
its due date or from the day it is done). Moving a repeating task to Done
leaves its next **copy** in To do, due on the repeat's next day; the copy
takes the repeat over.
_Avoid_: Recurrence, recurring task, schedule

**Sprint**: A time box with a first and a last day that tasks are pulled
into. It stays open until it is closed; closing it moves its unfinished tasks
to another open sprint or back to the backlog. The current sprint is the open
one that starts first. Epics are never in a sprint.
_Avoid_: Iteration, cycle

**Backlog**: The tasks in no sprint.
_Avoid_: Icebox, unplanned

**Label**: A coloured name a task can carry. Names are unique, ignoring case.
_Avoid_: Tag

**Custom field**: What the task views (the table, filters and grouping) call
a project's task property of the four kinds they show: text, a number, a
choice (a select, such as Engine: Unity or Godot) or a date. Every task
property is a database property of the project's tasks, whose database id is
the project's (#1162); the word goes when the task views move onto database
views (#1163). A task that moves to another project loses its values for the
old project's properties.
_Avoid_: Attribute, column (a column is how the table shows one)

**Task mention**: A chip in a page that shows a task's key, current title and
status. The task lists the page under Mentioned in.
_Avoid_: Task link, task reference

**Tasks block**: A block in a page that shows a live **Task list** or **Task
board**: the tasks that match its filter (project, status, label, epic), kept
current as they change. Tasks can be ticked off or opened from it. The filter
is saved with the page; agents read it as `[Task list](ariadne:tasks?…)`.
Made with `/tasks`.
_Avoid_: Database, query, to-do list (a to-do list is plain checkboxes)

**Web embed**: A live web page shown inside a page, at a height the user
picks, made with `/web`. It runs in a session of its own, apart from the app
and the browser profiles, opens in a browser tab with one click, and shows a
card with its address when the page can't load. Agents read it as
`[Site](ariadne:web?height=480&url=…)`.
_Avoid_: Iframe, web view (implementation words), link card (a card only
previews a link)

**Code link**: A commit whose message, or a pull request whose title, mentions a
task's key (`T-42`). Read from the Git history of the linked folders of the
task's project, and from GitHub; never stored.
_Avoid_: Commit reference, smart commit

## Projects and agents

**Project**: A game or product: a name, an icon and its linked folders. Pages
and tasks can belong to one; a page's children share its project.
_Avoid_: Workspace (that is all of Ariadne's data), space

**Project workspace**: What the user and agents work with in one project,
shown as the **Workspace** strip on its home: a tile each for its
instructions, memory, shared files and repositories (`ProjectWorkspace`,
`projects.workspace` in code), and **Ready to work**, which lists what stops
agents from working there, each with its fix. Always said with the project:
the workspace alone is all of Ariadne's data.

**Project instructions**: How work is done in a project, on its
**Instructions** page, which every chat and agent run in the project
follows (`ProjectInstructionsStore` in the host, `projects.instructions` in
code). The user writes them; agents get them through their own channel.
_Avoid_: Rules, system prompt, project prompt

**Project's AI model**: The provider and model a project starts the
assistant and Mail with (`AiChoice` in code). In the assistant, a Claude
model runs on the user's Claude sign-in. The user can still pick another
for each conversation.
_Avoid_: Default model (that is each provider's first, or Claude Code's own)

**Project home**: A project's own page of its progress, activity, pages,
open tasks, folders and latest runs, from the Project home row in the sidebar.
_Avoid_: Home (that is the view the app opens on), dashboard

**Project activity**: What happened in a project, newest first: pages changed
(one entry per page, person and day), tasks finished and runs ended, each with
who did it (`ProjectActivityEntry` in code). Read from page versions, task
activity and runs; it has no table of its own.
_Avoid_: Feed, timeline, log

**Project rail**: The narrow column of square tiles on the window's left
edge: Home and All projects at the top, a tile per project (pinned ones in
their own section first), Settings at the bottom. Choosing a tile scopes the
sidebar to that project. A tile shows the project's icon or first letter on
its **tile colour**, chosen in the Projects view or picked from its name.
_Avoid_: Project switcher (the menu it replaced), dock, sidebar

**Title bar**: The slim row along the top of a main window: the **app
menu**'s button, Hide sidebar, Back and Forward, and a search box that opens
the Ctrl+K palette, with the system's own window buttons at its right end.
The **app menu** is the one menu of every window command (New page, Edit,
View, Window, Settings, Quit), kept as the hidden application menu so its
keys work everywhere (`app-menu/`).
_Avoid_: Menu bar, toolbar, header (a view's own top row)

**Sample content**: A made-up project (Lantern Keeper) with linked pages,
tasks, a sprint and a daily note, added from Get started or Settings to try
Ariadne, and removed in one step (`SampleService`). Only what it added goes.
_Avoid_: Demo data, example workspace, seed

**Linked folder**: A folder on this computer that a project points to, where
its code lives. Ariadne remembers the path and never copies the folder.
_Avoid_: Repository, mount

**Folder index**: What the host keeps to search inside a linked folder's
files: which files hold which three-letter pieces, read again when a file
changes. Not a copy of the files.
_Avoid_: Code index, file cache

**Generated folder**: A folder a project's tools fill (Unity's `Library`,
Rust's `target`, `node_modules`), found by the marker file next to it and left
out of name search and the folder index.
_Avoid_: Build folder, junk folder

**Ariadne project**: The built-in project linked to the user's clone of
Ariadne's own source, with its docs as pages under Docs. **Improve Ariadne**
files an idea as a task there and queues a run on it, whose review opens the
pull request.
_Avoid_: Self project, dev project

**Run**: A coding agent (Claude Code, Codex, or an ACP agent such as Gemini
CLI) working in a project's linked folder, started from Ariadne, maybe for a
task (`AgentRun` in code). A **queued run** waits its turn, works on its own
branch, and ends in a review where the user accepts, sends back or discards
its changes. A **cloud run** works in a Claude Code session on claude.ai
instead of on this computer (`where: 'cloud'`).
_Avoid_: Job, session (that is the agent's own), remote run

**Needs you**: Everything that waits on the user across all projects:
permission prompts, runs ready for review and runs that failed, each an
**item** in a group (questions, plans and reviews, problems, your turn) with
one count every view shows (`NeedsYouItem`, `needsYouCount` in code). Items
come from **sources** (runs today); the host keeps only whether the user read,
snoozed or marked each one done, and a history of what left.
_Avoid_: Inbox (mail has one), notifications, attention (in the UI)

**Review comment**: A note the user leaves on lines of a queued run's
changes while it waits for review (`RunComment` in code). Comments stay as
drafts until **Send review** sends them all to the agent as one message,
with each one's file, lines and code; then they are sent and fold away.
_Avoid_: Page comment (that is a thread on a page's text), annotation

**Schedule**: A run the host starts on its own at a set time: every day,
weekdays or once a week, on the computer's own clock (`RunSchedule` in
code). A time missed while the host was not running starts once at its next
start. Paused schedules start nothing.
_Avoid_: Cron, job, routine (in the UI)

**Saved prompt**: What to do in a run, kept under a name to fill in New run,
a schedule or a task's run again (`SavedPrompt` in code). It belongs to one
project, or to all of them.
_Avoid_: Template, snippet (in the UI)

**Harness**: The agent program a run uses (Claude Code, Codex, Gemini CLI,
Antigravity CLI or Copilot CLI), each on the user's own installed and signed-in copy
(`RunHarness` in code). Shown to the user as the run's **agent**.
_Avoid_: Provider (that is an AI API, with its key in Settings)

**Connection**: A route Ariadne reaches models through: one signed-in tool
on this computer (Claude Code, Codex, Gemini CLI, Antigravity CLI, Copilot
CLI) or the
local model server (`ConnectionId` in code; a model choice's `provider` is
one). The same model can come through two connections, so pickers list
models under their connection and show the chosen one as `Claude Opus 5.5 ·
Claude Code`. The user can name each one in Settings › AI › Connections.
Each tool has a **default connection** (whose id is the harness's, using
the tool's own sign-in) and can have **added connections** (`AddedConnection`,
ids like `claude-0a1b2c3d`), each with its own **sign-in folder**: the
folder the tool keeps its login in, set per run through `CLAUDE_CONFIG_DIR`,
`CODEX_HOME` or `GEMINI_CLI_HOME`. A run records its connection. Settings
can **install** or **update** a connection's tool (`InstallTool`, through
`connections.install`) with that company's own installer or npm package.
_Avoid_: Provider in the UI, route (in code), account (that is who the tool
is signed in as), profile (browser profiles)

**Usage**: The tokens agent runs and assistant answers spent, one **usage
entry** per model turn (`usage_entries`, `UsageStore`): by tool, model,
identity, connection and project, and by type of token (input, cache read,
cache write, output, of which thinking). A run's header and a conversation's
title show their own; a turn whose tool did not say is **not counted**.
_Avoid_: Cost (that is tokens priced at API rates), billing

**Cost**: What usage would have cost at API prices (`UsageCost`,
`priceUsage` in contracts), worked out when shown from the **price table**
(`PriceTable`, `usage_prices`): LiteLLM's public list, downloaded at most once
a day, with a copy bundled in each build. A model it has no price for is
**Unpriced**; a model on a local model server is **Local**. Neither counts as
$0. **Cache savings** are cache-read tokens times the difference between the
input and cache-read prices.
_Avoid_: Bill, spend, charge (subscriptions bill nothing per token)

**Identity**: Who Ariadne works as: a name and one connection each for
Claude Code, Codex and Gemini CLI (`Identity`, `identities` table). One is
the **default identity** (Personal at first, made from each tool's default
connection), used outside projects, by Mail and by projects that pick none.
A project picks its identity (`identityId`); its runs and assistant replies
sign in with that identity's connections, and commit, push and open pull
requests as its Git author and GitHub account (`IdentityGit`), each signed
in with `gh` in a folder of the identity's own. A run records its identity
and those Git settings (`GitAs`) when it starts and keeps them for its
replies.
_Avoid_: Profile (browser profiles), account (who a tool is signed in as),
persona

**ACP agent**: An agent program that speaks the Agent Client Protocol over
stdio: Gemini CLI (`gemini --acp`), Antigravity CLI (`agy acp`) and
GitHub Copilot CLI (`copilot --acp --stdio`). Runs drive them all through
one harness.
_Avoid_: Agent alone (that is an outside tool using Ariadne's MCP server)

**Agent**: An outside AI tool, such as Claude Code, that reads and changes the
workspace through Ariadne's MCP server.
_Avoid_: Bot, assistant (that is the AI inside Ariadne)

**Assistant**: The AI the user talks to in conversations, through their
Claude Code sign-in or a local model, each with the same workspace tools. It shows full screen in the **Assistant view** (`chat`
in code) or in the **assistant panel**, the side panel beside a page, which
sends the open page along with a question. The sidebar row and Ctrl+J open
the panel beside a page and the view anywhere else.
_Avoid_: Chat, Ask AI (that rewrites selected text), AI panel, copilot

**Ask AI**: Asking the assistant to rewrite text selected in a page or a
task's description (improve, shorten, translate, or an instruction of your
own), from the formatting toolbar or Ctrl+Shift+J. Its answer is a
**suggestion** under the text that changes nothing until the user picks
Replace or Insert below. `rewrite.*` in the host and contracts, `ask-ai` in
the renderer.
_Avoid_: Rewrite (in UI text), AI edit, inline chat

**Search by meaning**: Search that finds pages and tasks close in meaning to
the query, from a model that runs on this computer. Shown under Related.
_Avoid_: Semantic search (in UI text), vector search

**Conversation**: A saved chat with the assistant about the whole workspace,
in the Assistant view or the assistant panel. Its replies link the pages and
tasks they read and list what they changed. It remembers who answered in it
(`AssistantChoice` in code), and new ones start with the project's AI model.
_Avoid_: Chat (for the saved item), thread, session

**Artifact**: A small, self-contained HTML page the AI made (a calculator, a
chart, a little tool), kept as an item of its own and shown running in a
sandboxed frame: from a reply in a dialog, and **embedded** in pages as
a block (`/artifact` picks one). The Assistant view's **Artifacts** list shows
them all, to open, rename or delete one; pages that embed a deleted one say so. It cannot reach the web unless the user presses **Allow web** on it,
and never the workspace.
_Avoid_: Widget, app, applet, embed (for the item itself)

**Reply change**: One change a reply in a conversation made to the workspace
(a page created, added to, edited or renamed; a task created or updated; an
artifact made or changed),
listed under the reply with **Undo**, which takes back exactly that change.
_Avoid_: Edit, action

**Memory**: Facts and preferences the assistant keeps in mind in every
conversation, on an ordinary page titled "Memory" that the user reads and
edits. A reply can only **suggest** a fact to remember; it goes on the page
when the user presses **Save to memory** under the reply.
_Avoid_: Profile, custom instructions, context

**Project memory**: What has been learned about one project, on an ordinary
page titled "Memory" in that project, which every chat and agent run in the
project keeps in mind beside the user's own Memory page (unless the project
turns that off with **Use my Memory in this project**). The user adds to it
with **Remember in project** on selected text, or by saving a chat's
suggestion to **This project**; agents in its runs add notes under
**From agents** themselves.
_Avoid_: Project notes, knowledge

**Note from an agent**: A line an agent saved to a project's Memory page with
its `remember` tool, under the **From agents** heading, with the day and a
link to the run (`AgentNote`, table `agent_notes`). The run shows it as a
**Remembered** row with **Edit** and **Undo**, and the Memory tile counts the
ones the user hasn't seen.
_Avoid_: Agent memory, learning

**Shared folder**: A real folder on the user's computer that the user and every
agent run in a project read and write, for designs, notes, screenshots, reports
and hand-offs (`SharedFolders`, `project_context.shared_folder`). Shown as the
**Shared files** tile and Settings group. Ariadne keeps only its path; a project
with no linked folder runs its agents there.
_Avoid_: Project files (those are the linked folders' files), attachments, drive

**Browser tab**: A web page open inside Ariadne, in the Browser view. Tabs
belong to a window, browse in their own session apart from the app, and close
with the window. Agents can list, open and read tabs through MCP; a tab an
agent opened says **Agent** in the tab row.
_Avoid_: Web view, webview, embed

**Clip**: What a browser tab adds to a page: a link card for the web page, or
the text selected in it or its article, under a "From" line that links back to
it. Clips go at the end of the page chosen in the Clip panel.
_Avoid_: Web clipper, snippet

**Site rule**: A site (`contoso.com`, or `*.contoso.com` for it and its
subdomains) sent to a browser profile in Settings › Browser, so links to it
from other apps open in that profile.
_Avoid_: Site permission (what a site may use), profile switching

**Bookmark**: A web address the user starred in the browser's address bar,
with its title. Bookmarks are the same in every browser profile.
_Avoid_: Favourite (that is a starred page, task or conversation), saved site

**Browsing history**: The pages the user's own browser tabs showed, one
visit at a time, per browser profile, kept for 90 days. Agents' tabs are never
recorded. The History list and the `browserHistory.*` methods show it.
_Avoid_: History alone (that is a page's versions), recent sites

**Time entry**: A stretch of time spent on a task, from a start to an end. A
task's tracked time is the sum of its entries.
_Avoid_: Log, session

**Timer**: A time entry that is still running: it has a start and no end. Only
one runs at a time; starting another stops it.
_Avoid_: Stopwatch, clock

**Mail account**: The one IMAP account the Mail view reads, connected with its
server, its SMTP server for replies, a user name and an app password, or with
**Sign in with Microsoft** for Outlook.com and Microsoft 365. The password or
Microsoft sign-in stays in the computer's keychain, not in the workspace.
_Avoid_: Mailbox, email integration, Outlook login

**Message**: One mail in the account's inbox. Opening it in Ariadne marks it
read in Ariadne; **Make task** turns it into a task with its sender and text.
_Avoid_: Email (for one message), mail item

**Triage**: Labelling unread messages with the AI as **Needs reply**, **FYI**
or **Newsletter**, each with a one-line summary. Triage never marks a message
read.
_Avoid_: Sort, classify

**Reply draft**: The reply to a message being written, by the user or the AI
(**Draft reply**), kept until it is sent or discarded. Only the user's press of
Send sends it, to the address the message names.
_Avoid_: Response, answer

**Palette**: The Ctrl+K box that finds pages and tasks and runs commands.
Text after `>` lists only commands.
_Avoid_: Spotlight, launcher, quick open

**Command**: Something the window can do from the palette, such as New task
or Switch to dark theme, and maybe from a key (Ctrl+D runs Open Today). Each
view adds its own to the window's command registry
(`renderer/commands/registry.ts`).
_Avoid_: Action (in UI text), shortcut (for the command itself)
