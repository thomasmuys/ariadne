# Projects

A project groups pages, tasks, saved task views and agent runs around one goal, and can link to folders on your computer. Your projects live in the **project rail**, the narrow column of square tiles on the far left.

![The project rail with a project's menu open, showing Archive project and Edit project, beside the Projects view](/shots/projects.png)

## Create a project

1. Choose **+** (Create or edit projects) at the end of the project rail. Projects lists every project with how many folders it links, **Open** and **Settings**.
2. Type a name, such as "Ember Run", and press Enter.

You can also [ask the assistant](/use/assistant#set-up-a-project) to set up a project with pages and tasks, rename it, change its description or tile, or move it in the list.

You can edit the project’s name, description, tile, folders, AI model, identity and cloud runs in [Settings › General › Projects](/settings/general#projects). Right-click its tile and choose **Edit project…**, choose **Settings** next to it in Projects, choose **Edit project** on its home, or press Ctrl+K and type `project settings`.

## Give a project an icon and a colour

Each project shows in the rail as a square tile: its icon, or else the first letter of its name, on a colour picked from its name. To change them, right-click its tile and choose **Edit project…**, then under **Name and tile**:

- click the **Icon** tile to pick an emoji, or type or paste one; **Remove icon** goes back to the letter;
- choose a **Tile colour**, or **From its name** to go back to the colour Ariadne picked.

## Link folders

In the project's settings, choose **Link folder…** under **Folders** and pick a folder, such as your game's repository. A project can have several. Linked folders are where [agent runs](/use/agent-runs) work, and agents started in one of those folders see only that project's pages and tasks. Commits and pull requests that mention a task's key (`T-3`) show on that task; see [Tasks › Code](/use/tasks#code).

## Clone a repository

To get a repository that isn't on your computer yet, choose **Add repository…** under **Folders** in the project's settings, or press Ctrl+K and type `add repository`.

1. Type or paste its address: a GitHub link such as `https://github.com/acme/game`, an SSH address such as `git@github.com:acme/game.git`, or just `acme/game` for GitHub. A link to a file on GitHub works too.
2. Ariadne suggests a new folder, `Code/<name>` in your home folder (`game-2` when that one already holds files). **Change…** picks another place for it. The dialog says who it clones as: the project's [identity](#choose-who-a-project-works-as) and its GitHub account, so a private repository of your work account comes down as that account.
3. Choose **Clone** (or press Enter). The dialog shows each step with how far it is and how fast: Connecting, Preparing, Downloading, Writing files, and **Downloading large files** for a repository that keeps them in Git LFS. **Cancel clone** stops it and removes what it wrote; a folder that was there before stays, empty. You can **Close** the dialog: the clone goes on, and its progress shows under **Folders** in every window, with **Cancel**.

![Add repository… after cloning Hello-World into Ember Run, with the new folder listed under Folders as cloned](/shots/clone-repository.png)

When it is done, the folder is linked to the project, and **Folders** shows where it came from and its default branch, such as _Cloned from github.com/acme/game · default branch main_. **Open folder** shows it in your file manager.

If it fails, nothing is left behind, and Ariadne says why in plain words with the fix:

- the identity can't get the repository (private, a wrong address, or not signed in): **Sign in as …** opens [Settings › Identities](/settings/ai#identities);
- the folder can't be written or the disk is full: **Pick another folder**;
- no connection, or anything else: **Try again**.

If the project is deleted while its repository clones, the finished folder is kept and Ariadne says where it is, so you can link it to another project.

A clone that failed stays under **Folders** with its fix and **Dismiss** until you deal with it. A repository that uses Git LFS when Git LFS isn't installed is cloned anyway, with a note that its large files are placeholders until you install Git LFS. Ariadne only takes https and SSH addresses, and asks you to leave a password or token out of the address: sign the identity in instead.

## Choose a project's AI model

In the project's settings, **AI model** picks the model the assistant and Mail start with while that project is chosen, and the one [Ask AI](/use/pages#rewrite-with-ask-ai) rewrites the project's pages and tasks with. Models are listed under the connection they run through, such as **Claude Code**. Projects without one use the default in [Settings › AI](/settings/ai).

Conversations with the [assistant](/use/assistant#conversations-in-a-project) started while a project is chosen belong to it: the Assistant view lists them first, and their replies follow the project even after you switch.

## Choose who a project works as

If you added [identities](/settings/ai#identities), such as a Work one with your work accounts, **Identity** in the project's settings picks the one it works as. Its agent runs and assistant replies then sign in with that identity's connections. **Default** follows the default identity. Project home shows **Works as** with the identity's name beside **Edit project**; click it to change it.

When you link a folder whose repository is on GitHub under an account or organisation that one identity alone knows (its own **GitHub account**, or an owner where its agent runs opened pull requests from Ariadne), the project offers that identity: **Use Work** switches the project to it, **Not now** keeps the one it has. Ariadne never switches on its own.

## Switch projects

Click a project's tile in the rail; hover it to see its name. With a project chosen, its name shows at the top of the sidebar, the sidebar shows only its pages, Tasks only its tasks, and new pages and tasks join it. **All projects** (the grid at the top of the rail) shows everything. Ariadne reopens on the project you used last.

When you have more projects than fit, only the list of projects scrolls; Home and Settings stay where they are.

## Pin and order projects

Right-click a tile and choose **Pin to top** to keep it in its own section above the others; **Unpin** puts it back. Drag a tile up or down to reorder it within its section, or use **Move up** and **Move down** in the same menu.

With the keyboard, Tab to the tiles and use the Up and Down arrows, Home and End. **Alt+Up** and **Alt+Down** move the project, and the menu key or **Shift+F10** opens its menu.

To move a page into a project, open it and pick the project in the menu above its title.

## Archive a finished project

When a project is done, archive it instead of deleting it. Right-click its tile and choose **Archive project**, or choose **Archive project** under **Archive or delete** in its settings. With the project chosen, **Archive project** in Ctrl+K does the same. A notice offers **Undo** for a few seconds.

An archived project leaves the rail, the project menus, **All projects**, Home, the daily note and search. Nothing is deleted: its pages, tasks, folders and settings stay as they were. Agents can't start runs in it until you bring it back.

To read it, open Projects (**+**) and find it under **Archived projects**: **Open** shows its pages and tasks, with _(archived)_ after its name at the top of the sidebar. **Restore** puts it back in the rail where it was, and **Delete project** (press it twice) deletes it; its pages and tasks stay, in no project. Deleting removes the project’s [run working copies](/settings/ai#working-copies), including uncommitted changes in them. Your linked folders and Git branches stay. Its settings can still be changed: pick it in [Settings › General › Projects](/settings/general#projects), where **Restore project** brings it back too. **Restore project** followed by its name in Ctrl+K works too.

## Project home

With a project chosen, **Project home** in the sidebar shows what agents work with in the project, how the project is going, what happened lately, its pages, open tasks, agent runs and the files in its linked folders.

![A project's home with its Workspace tiles, its progress, the tasks due this week and its recent activity](/shots/project-home.png)

### Workspace

**Workspace**, under the project's name, has a tile for each part of what you and your agents work with in the project:

- **Instructions** is how work is done in the project, written once on a page that every chat and every agent run in the project follows. With none yet, the tile says **Write how work is done here, for every chat and run**: click it to make the page (see [Instructions](#instructions) below). Once there is one, the tile says how long it is, and clicking it opens the page.
- **Repositories** lists the project's linked folders: for each, its name and the Git branch checked out in it, or **Folder** when it isn't a Git repository, or **Not found** when it isn't there any more. The first line counts them, such as _2 repositories, 1 folder_. Two linked folders in the same repository count as one repository. Ariadne looks again whenever you come back to the window, so a branch you switched in a terminal shows at once. Click the tile to link, unlink or change folders in the project's settings; with no folder linked yet, the tile says **Link a folder or repository** and clicking it takes you there. If Ariadne can't check the folders (for example while it is reconnecting), the strip says why, with **Try again**.
- **Memory** is what you and your agents learned about the project, kept on a page that every chat and run in the project keeps in mind. With none yet, the tile says **Keep what you and agents learn about the project**: click it to start the page (see [Memory](#memory) below). Once there is one, the tile counts its lines, and clicking it opens the page.
- **Shared files** is a folder on your computer that you and every agent in the project read and write (see [Shared files](#shared-files) below). With none yet, the tile says **A folder you and agents both read and write**: click it to make one in _Documents › Ariadne_ and list it. Once there is one, the tile counts its files, says how many came in since you last looked (_24 files, 3 new_) and names the folder, and clicking it opens the list of shared files further down the home. A folder that isn't there any more says **Folder not found**, with **Make it again** beside the tile; clicking the tile opens its settings.

While something stops agents from working in the project, **Ready to work** above the tiles says how many things are left and lists each with a button that fixes it:

- **Agents need a folder to work in**: **Link a folder…** opens the project's settings at its folders, and **Choose a shared folder…** picks a folder to share instead. A project with a [shared folder](#shared-files) and no linked folder runs its agents in the shared folder, so making one on the Shared files tile fixes this too.
- A linked folder **wasn't found**: **Change folders…** opens the same place, to unlink it or link where it is now.
- The **shared folder wasn't found**: **Make it again** makes it where it was.
- **This project is archived**: **Restore project** brings it back, with **Undo**.

Once nothing is missing, **Ready to work** goes away.

When a linked repository has its own instruction files (`CLAUDE.md` or `AGENTS.md`) that you haven't answered for, the strip asks **Follow _its name_'s instructions?** above the tiles, once per repository in each project, with the first lines of its file. **Follow** makes chats in the project follow them; **Don't follow** leaves them out. See [Repository instructions](#repository-instructions).

### Instructions

A project's **Instructions** page says how work is done in it: what the project is, how to work, what to avoid. You write it once, and every chat asked in the project and every agent run started in it follows it, whichever tool answers: Claude Code, Codex, Gemini CLI or another agent, on this computer or in the cloud.

To start one, click the **Instructions** tile on the project's home, or choose **Edit instructions** in Ctrl+K. Ariadne makes a page called _Instructions_ at the top of the project's pages, with three headings to fill in: **What this project is**, **How to work** and **What to avoid**. Nothing is sent until you write something under them. Write it like any other page, with lists and links to other pages: an agent gets the linked page's title and can read it with Ariadne's tools.

- **Who sees it.** Each chat in the project gets the page with every question, and each run gets it when its agent starts. A run that is working keeps what it got, and its header says **Instructions changed since this run started** once you change the page, with **Send the new version** (it goes to the agent as a message) and **Dismiss**. When you reply to a run that has stopped working, its agent gets the page as it is then, and the run says so. A cloud run started with very long instructions starts without them and says so.
- **What it was told.** Every run has **What it was told** in its header, and every chat reply in a project a **Used** line, so when an agent didn't follow a rule you can see whether it had it. See [What it was told](/use/agent-runs#what-it-was-told).
- **Only you write it.** The assistant and agents can read the page but not change it, since every later chat and run would follow what they wrote.
- **Repository files.** If the project's repository has its own `AGENTS.md` or `CLAUDE.md`, agents still read it, and chats follow it once you say so (see [Repository instructions](#repository-instructions)); where the two disagree, the Instructions page wins.
- **How long.** The note at the top of the page says it is followed and how many characters it has. Past 8,000 characters an amber mark says it is longer than advised: shorter instructions cost less and are followed better. Past 32 KB the line turns red, and chats and runs get only the first 32 KB; a run says so in its conversation.
- **Undo and history.** Every change is in the page's **History**, so **Undo** and **Restore version** work as on any page. Moving the page to the trash stops chats and runs from getting it; **Edit instructions** then starts a new page, and restoring the old one from the trash leaves it an ordinary page.

### Memory

A project's **Memory** page holds what has been learned about the project: that its tests need `xvfb-run`, who to ask about the server, which build is live. Every chat asked in the project and every agent run started in it keeps it in mind, beside your own [Memory](/use/assistant#memory) page.

To start one, click the **Memory** tile on the project's home, or choose **Open project memory** in Ctrl+K. Ariadne makes a page called _Memory_ among the project's top pages, right after its Instructions page, with a line saying what it is for. Write on it like any page.

![Settings › Projects › Memory, with Use my Memory in this project ticked](/shots/settings-project-memory.png)

- **Remember in project.** Select text in a chat's answer or a run's reply, in a project, and a **Remember in project** button shows under it: it adds the text to the end of the project's Memory page as a list item, making the page if there is none yet. The notice that says so has **Undo**. From the keyboard, choose **Remember selection in project** in Ctrl+K while the text is selected.
- **This project or Everywhere.** When the assistant suggests saving something you told it in a project's chat, the suggestion asks **This project** or **Everywhere**, with the likely one picked: **This project** puts it on the project's Memory page, **Everywhere** on your own. Pick the other before you press **Save to memory** to change where it goes.
- **Use my Memory in this project.** Your own Memory page goes to every chat and run in a project too, unless you untick **Use my Memory in this project** in [Settings › Projects](/settings/general#projects) under **Memory**: then the project's chats and runs get only the project's page. Do that when your own preferences don't fit the project.
- **Who sees it.** Each chat in the project gets both pages with every question, and each run gets them when its agent starts, beside the project's instructions. A run's [What it was told](/use/agent-runs#what-it-was-told) and a chat reply's **Used** line say which versions it got.
- **From agents.** An agent working in one of the project's runs can save what it learned that later work will need, such as how to run the tests. Each note lands at once as a list item under a **From agents** heading at the end of the page, with the day and a link to the run that wrote it. In the run, a **Remembered** row shows the note with **Edit** (change its words on the page; **Enter** saves, **Esc** cancels) and **Undo** (take it off the page again). Notes you took off say **Removed from memory**. An agent saves at most 10 notes per run, each up to 500 characters, and never the same note twice. Your own agents outside a run can save notes too when they name the project, up to 10 a day; those have no run to show them, so change them on the page.
- **New notes.** The **Memory** tile on the project's home counts notes from agents you haven't seen yet, such as **2 new notes from agents**. Opening the Memory page clears the count.
- **Chats suggest, agents save.** In a chat the assistant only suggests what to remember, and nothing is saved until you press **Save to memory**. Your own Memory page is never changed by an agent.
- **Tidy memory.** Once the page is longer than chats and runs can take, the tile shows **Tidy memory**, also in Ctrl+K as **Tidy project memory**. It opens the page and asks the AI to merge repeated notes and move old ones under an **Older** heading, keeping every fact and link. As with any [Ask AI](/use/pages#rewrite-with-ask-ai) rewrite, you see the result first and keep it with **Replace**; **Ctrl+Z** puts the page back. A page over 20,000 characters is too long to tidy at once: select a part and use Ask AI on it, or move older notes to a page of their own.
- **How long.** Chats and runs get the first 8,000 characters of the page; past that the tile and the note at the top of the page say so.
- **Undo and history.** Every change is in the page's **History**. Moving the page to the trash stops chats and runs from getting it; **Open project memory** then starts a new page.

### Shared files

A project's **shared folder** is a real folder on your computer for the files you and your agents pass to each other: designs, notes, interviews, screenshots, reports and hand-offs. Every agent run in the project can read and write it, whichever agent works in it, and is told where it is. Other apps can open and save into it like any folder.

![Settings › Projects › Shared files on Ember Run, with its folder, its file count, and Open folder, Change… and Stop sharing](/shots/settings-project-shared-files.png)

- **Make one.** Click the **Shared files** tile on the project's home, or **Make a shared folder** in [Settings › Projects](/settings/general#projects) under **Shared files**. Ariadne makes a folder named after the project in _Documents › Ariadne_ (with a number after the name when that is taken) and a notice offers **Open folder**.
- **Or choose one.** **Choose a folder…** shares a folder you already have, such as one in OneDrive or Dropbox. **Change…** shares another one instead, with **Undo** in the notice.
- **Open it.** Click the tile, or choose **Open shared files** in Ctrl+K, to open the [list of shared files](#the-shared-files-list) on the project's home. **Open folder** in Settings opens the folder in your file manager.
- **Search inside shared files**, under **Shared files** in Settings, is on at first: Ctrl+K and the project's **Find a file or words in files** find words inside the folder's text files, as they do in linked folders. File names are always found.
- **What agents get.** Each run's agent may read and write the folder beside the folder it works in: Claude Code gets it as an added folder, Codex as a folder its sandbox may write, and other agents (Gemini CLI and the like) as an added folder when they take one; every agent is told its path. A run's [What it was told](/use/agent-runs#what-it-was-told) shows it under **Shared files**. Cloud runs can't reach a folder on your computer, so they don't get it. Your own agents see each project's shared folder in Ariadne's project tools too, and can list, read, add to and rename its files with them.
- **In chats.** The assistant in a project's conversations can list and read the shared files, write new text files there, make folders and rename, with **Undo** under its reply; type **@** in the question box to attach a shared file to your question (see [Assistant](/use/assistant#attach-files-pictures-and-pages)).
- **A project with no code.** A project with no linked folder, such as a book or a piece of research, runs its agents in its shared folder: ask for a summary of the interviews there, and the report lands next to them.
- **Folder not found.** If the folder was moved, deleted or is on a drive that isn't connected, the tile and Settings say **Folder not found**. Runs start without it and say so. **Make it again** makes it where it was; **Find it…** shares the folder where it is now.
- **Stop sharing.** Agents stop getting the folder; the folder and its files stay where they are. The notice has **Undo**.
- **Nothing is deleted.** Ariadne only remembers where the folder is. Deleting or archiving the project leaves the folder and its files alone.

#### The shared files list

**Shared files** on the project's home lists what is in the folder, one folder at a time: folders first, then files, each with its size and when it came in. Click **Shared files** to open or close the list; Ariadne remembers which. It follows the folder as it changes, so a report an agent writes or a file you save from another app shows up without opening the list again.

![A project's home with Shared files open, listing folders and files, some marked New](/shots/project-shared-files.png)

- **New files.** Files made, saved or copied into the folder since you last had the list open are marked **New**, and the Shared files tile counts them until you open it. A file you move in from elsewhere on the same disk keeps its old date, so it isn't marked.
- **Open.** Double-click a file, or press Enter, to open it in its usual app; a program or script is only shown in its folder. Double-click a folder, or press Enter, to go into it; the path above the list takes you back, as does **Up a level** or Backspace.
- **Show in folder** (Shift+Enter) shows the picked file or folder in your file manager.
- **Add files.** Drop files or folders from your computer onto the open list, or copy them and press Ctrl+V in it: they are copied into the folder shown. A screenshot on the clipboard is saved as a picture named like _Screenshot 2026-12-12 at 13.04.05.png_. A name that is taken gets a number after it.
- **New folder** (Ctrl+Alt+N) makes a folder and puts its name in a field for you to type over.
- **Rename** (F2) puts the name in a field: Enter keeps it, Esc puts it back. A name that a computer would refuse, or one that is taken, says why.
- **Link in page…** on a picked file opens a small list of the project's pages: type to find one and pick it, and a chip that opens the file goes at the end of that page, which then opens. Esc closes the list.
- **Delete** (Delete) moves the picked files and folders to your computer's trash, with **Undo** in the notice. Until the notice goes, nothing has left the folder; after it, **Put back** in your computer's trash returns them to where they were.
- **Pick several** with Shift+click or Shift+↑ ↓, Ctrl+click or Ctrl+Space, or Ctrl+A for all, then **Delete** them together.
- **No folder yet**, or **Folder not found**: the list offers **Make a shared folder** or **Make it again**, and **Choose a folder…** or **Find it…**.

![Shared files with Pitch.md picked and Link in page… open, listing the project's page Design notes](/shots/project-shared-link.png)

### Repository instructions

Many repositories carry their own instructions for anyone working on their code: an `AGENTS.md`, a `CLAUDE.md`, or both. Ariadne makes every chat and agent follow them, whichever tool answers.

![Ember Run's home asking Follow ember-run's instructions?, with the start of its AGENTS.md and Don't follow and Follow](/shots/project-repository-ask.png)

- **Agent runs** read them by themselves, as they would in a terminal: Claude Code reads `CLAUDE.md` (or `AGENTS.md` when there is no `CLAUDE.md`), Codex, Antigravity CLI and Copilot CLI read `AGENTS.md`, and Gemini CLI reads `GEMINI.md` and, in Ariadne, `AGENTS.md` too, unless your own Gemini CLI settings name its files (`context.fileName`), which Ariadne leaves as they are.
- **Chats** follow a repository's files once you say so. A file in a repository someone else wrote could ask anything, so the project's home asks **Follow _its name_'s instructions?** once per repository in each project, showing how the file starts; until you answer, chats don't get it. Chats read `CLAUDE.md` first and then `AGENTS.md`, in the linked folder and every folder above it up to the repository's top, with the files they import (written `@docs/style.md`); a file imported by another is read once, so a `CLAUDE.md` that only says `@AGENTS.md` sends `AGENTS.md` once. Files are read afresh for every question, so a change you save to `AGENTS.md` shows in the next reply. A reply's **Used** line lists the files it was sent.
- **Several repositories.** Each repository is asked about on its own. Chats get at most 32 KB of repository files in all: smaller repositories go first, and a repository that doesn't fit is left out, which the reply's **Used** line says when you point at it.
- **Change your answer** in [Settings › Projects](/settings/general#projects), under **Repository instructions**: tick or untick **Follow in chats** for each repository, with a notice that says what changed.
- **Save as AGENTS.md…** writes the project's Instructions page into the repository's `AGENTS.md`, to share your instructions with others who work on it: a new file, or a section **Project instructions** at the end of the file there, which a later save replaces. A box says what will happen before anything is written. The change is left uncommitted, for you to review and commit in Git, and **Undo** in the notice puts the file back (unless it changed since) along with the switches the save set. Press Ctrl+K and type `save instructions as AGENTS.md` to get there from anywhere.
- **Use the repository's file only.** Once the repository's `AGENTS.md` holds your instructions, this stops sending the Instructions page to chats and runs, so they don't get the same rules twice; the Save box ticks it for you, and follows that repository in chats. It can be ticked only while chats follow a repository with instruction files, so they always get some. The Instructions page and its tile then say **Not sent**. Untick it, or press **Undo**, to send the page again.

### Progress

**Progress** shows how many of the project's tasks are done and how many are still open, with a bar. Epics don't count themselves, since their tasks do. Each epic gets its own row with a bar and a count such as _2/5_ of the tasks inside it (subtasks included); click it to open the epic.

**Due this week** lists the open tasks due by Sunday, soonest first. Tasks whose day has passed come first, marked **Overdue**. Click one to open it.

### Activity

**Activity** lists what happened in the project over the last seven days, newest first, with who did it: **You**, **The assistant**, or the agent by name (such as _Claude Code_).

- A page you or an agent changed, once a day per person, however many edits it took. Each day starts at midnight in your time zone, even when the clocks change. Changes show once Ariadne saves a version of the page, about a minute after the typing stops.
- A task that was finished.
- An agent run that finished, failed, was stopped or was cut off.

Click an entry to open its page, task or run. **Show older** loads earlier entries. Activity updates by itself when something new happens, in every window. **Show project activity** in Ctrl+K opens the project's home with the keyboard on Activity.

Agents and the assistant can read the same feed with the `read_project_activity` tool, for example to sum up the week.

### Files

**Files** on the project home lists each linked folder. Click a folder to open or close it; folders inside are read only when you open them. Ariadne leaves out `.git` and any folder Git ignores (such as `build/` in a typical `.gitignore`), and never changes anything in your folders from here.

- Type in **Find a file or words in files** to search every linked folder, and the project's [shared folder](#shared-files), at once. Matches come in two groups. **Names** lists files whose name holds what you typed, each with the folder it is in. From three letters on, **In files** lists the lines inside files that hold your words, ignoring case and finding parts of words too (`wave` finds `SpawnWave`): each file with its folder, and under it up to five lines with their line numbers and your words highlighted. Click a line to open its file, or point at the file for **Show in folder** and **Link in page…**. Point at a line (or move to it with Tab) for **Link in page…**, which adds a chip that keeps the line, such as `Director.cs:42`, and **Ask an agent…**, which opens a new [agent run](/use/agent-runs#start-a-run) in the project with the file, line number and the line itself already in **What to do**: add your question and start it. Names show first and never wait for the search inside files. The first time Ariadne reads a linked folder, the list says how far it is (for example _Reading files: 40,000 of 150,000_) and shows what it has found so far. Files over 1 MB, images and other binary files, and files that are not plain UTF-8 text are not searched inside. In a Git folder both searches skip every file Git ignores, such as `.env`, even though such files still show in the tree. They also skip folders that tools fill with generated files, wherever such a project sits in the linked folder: a Unity project's `Library`, `Temp`, `Obj`, `Logs` and `UserSettings`, Unreal's `Intermediate`, `Saved`, `DerivedDataCache` and `Binaries`, Godot's `.godot`, `bin` and `obj` next to a `.csproj`, Rust's `target`, Gradle's `build` and `.gradle`, Python's virtual environments and `__pycache__`, and `node_modules`. You can switch any of those back on, and leave out more, as below. Press Escape to go back to the folders.
- To leave a folder out of both searches, right-click it (or select it and press the menu key or Shift+F10) and choose **Leave out of search**. The folder stays in the tree, marked **Left out of search**, and its files stop showing in **Names** and **In files**. Right-click it again and choose **Search it again** to bring it back. Folders, patterns and generated folders are all listed under the folder in [Settings › Data › Folder search](/settings/data#folder-search), where you can change them too.
- Click a file to open it in its usual app. A program or script (such as `.exe`, `.bat` or `.sh`) is only shown in its folder, so you decide whether to run it.
- Point at a file (or move to it with Tab) for **Show in folder**, which shows it in your file manager, and **Link in page…**, which lists the project's pages. Pick one and Ariadne adds a chip for the file at the end of that page and opens it. Clicking the chip opens the file, as long as it is still in one of your projects' folders.
- **Show in file manager** next to a linked folder opens the whole folder, and **Link folder…** links another.

## The Ariadne project

If you have a copy of Ariadne's own source, **Improve Ariadne** adds a built-in Ariadne project with its docs as pages. See [Improve Ariadne](/use/agent-runs#improve-ariadne).
