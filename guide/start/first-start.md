# First start

Ariadne opens on [Home](/use/home). On a new workspace, Home shows a **Get started** checklist with four steps, and an offer to explore Ariadne with sample content first. Each one ticks itself when it is done, and **Hide guide** puts the checklist away for good.

![Home with the Get started checklist](/shots/home.png)

## 1. Create a project

A project keeps the pages, tasks and agent runs of one goal together, such as a game or a website. Choose **Open Projects**, or **+** in the project rail, type a name and press Enter. See [Projects](/start/projects).

## 2. Link a folder

Agent runs work in a project's folder, such as a code repository. Right-click the project's tile and choose **Edit project…**, then **Link folder…** under **Folders**, and pick the folder.

## 3. Connect an AI tool

The assistant answers through an AI tool on your own subscription: Claude Code, Codex or Gemini CLI, or a model server on your computer. This step is done as soon as one of them is ready, and it shows the same state as [Settings › AI](/settings/ai#assistant-and-subscriptions).

Until then, the step names one tool, says what is wrong with it and how to fix it: a tool that is installed but needs attention comes first, otherwise Claude Code. For example, if Claude Code is installed but not signed in, run this once in a terminal:

```sh
claude auth login
```

Come back to Ariadne and choose **Check again**; the step also checks again on its own when you switch back to Ariadne. If the tool is not installed, **How to install** opens its install page. Agent runs can use other agents too (Codex, Gemini CLI, Antigravity CLI, Copilot CLI); see [Agent runs](/use/agent-runs).

## 4. Try quick capture

Press **Alt+Shift+Space** (Control+Shift+Space on macOS, with the ⌃ key, not ⌘) from any app, type a note and press Enter. It lands in your **Inbox** page. Press Tab in the box to make it a task instead. See [Quick capture](/use/home#quick-capture).

## Explore with sample content

Under the steps, **Explore with sample content** fills the workspace with a small made-up game project, **Lantern Keeper (sample)**, and opens its **Start here** page. It has:

- a few pages that link to each other, one inside another;
- eight tasks across To do, Doing and Done, with an epic, priorities, due dates and one task blocked by another;
- **Sample sprint**, which runs for two weeks from today;
- yesterday's daily note.

![The sample content's Start here page](/shots/sample-start-here.png)

Change anything you like. When you are done, choose **Remove sample content** under the steps, or in **Settings › Sample content**, and press it again to confirm. Everything the sample added is deleted for good, with any changes you made to it. Your own pages and tasks stay, even ones you put inside the sample project or under a sample page. The sample project doesn't count as **Create a project**: that step waits for a project of your own.

## Find your way around

The slim **title bar** along the top of the window has:

- on the left, the **menu** button (☰), **Hide sidebar**, and **Go back** and **Go forward**;
- in the middle, **Search or run a command**, which opens the same search as Ctrl+K;
- on the right, the window's own minimise, maximise and close buttons. Hover over maximise to snap the window into a layout on Windows 11.

Drag the bar to move the window, and double-click it to maximise or restore it.

The **menu** holds every command the old menu bar had: **New page** (Ctrl+N), **New window** (Ctrl+Shift+N) and **Quick capture**, then **Edit**, **View** and **Window**, then **Settings** (Ctrl+,), **Keyboard shortcuts**, **Help and guide** and **Quit Ariadne**. Press **Alt** on its own, or **F10**, to open it from the keyboard; the arrow keys move through it and into **Edit**, **View** and **Window**, a letter jumps to the item starting with it, Enter chooses and Esc closes. Every key in the menu works without opening it.

![The title bar's menu, with View open](/shots/title-bar-menu.png)

The narrow **project rail** on the far left has:

- at the top, **Home** and **All projects**;
- your projects as square tiles, pinned ones first (see [Projects](/start/projects#switch-projects)), and **+** to create or edit projects;
- at the bottom, the **status** icon and **Settings**.

The sidebar next to it has:

- the chosen project's name at the top, or **All projects**;
- **New page**, with **▾** for templates;
- **Search** (Ctrl+K), **Assistant** (Ctrl+J), **Today** (Ctrl+D), **Upcoming**, **Tasks**, **Calendar**, **Agent runs**, **Mail** and **Browser**, each with its icon;
- **Project home**, **Favourites** and **Recent** when they have something to show;
- your **Pages** and the **Trash**.

The title bar, rail and sidebar share one quiet background, and what you are working on sits on a raised panel beside them. The sidebar's entries stay a little dimmed until you point at one, and the place you are in shows bright and highlighted. Point at an entry, or move to it with Tab, to see its key at its right end; the key is also in the tooltip.

Press **Ctrl+\\** (or **Hide sidebar** in the title bar) to hide the sidebar and keep only the rail, and **Ctrl+/** to see every keyboard shortcut.

### See the app's status

The **status** icon (a small heartbeat line) near the bottom of the rail says how Ariadne is doing. Rest the pointer on it, move to it with Tab, or press it, to see:

- whether the app is connected to its background service, the host, which keeps your workspace: **Starting**, **Connected**, **Reconnecting** or **Offline**, with the host's version or what went wrong;
- **Agent access off** if agents you connect over [MCP](/reference/mcp) can't reach your workspace, for example because another program holds its port;
- how much memory and CPU Ariadne uses right now, such as **Memory 1.2 GB · CPU 4%**, updated every 2 seconds while the panel shows, and marked **(app only)** while the background service is not connected. Click it to see each part in [Settings › Diagnostics](/settings/ariadne#memory-and-cpu);
- **Needs you**: anything in Settings waiting for you, such as an update ready to install or a backup that failed. Click one to open it;
- **Open Settings › Updates** for the full details.

![The status panel beside the rail's status icon](/shots/app-status.png)

While all is well the icon stays quiet. A coloured dot on it means something is off: amber while the host is reconnecting (or still starting after a few seconds) or agent access is off, grey when the app is offline.

### Go back and forward

**Go back** and **Go forward** in the title bar, and the **back and forward buttons on your mouse**, take you to the place you were before, and forward again, as in a web browser: a page, the task list or a task, Home, a project's home, Projects, the assistant, Agent runs, Mail, the Browser or Settings. **Alt+←** and **Alt+→** do the same (**⌘[** and **⌘]** on macOS), and so do **Go back** and **Go forward** in the Ctrl+K search. The title bar's buttons are greyed out when there is no place left that way. Ariadne remembers the last 100 places in each window and skips any you deleted since. From a page's **History**, back returns to the page.

In the [Browser](/use/browser#tabs-and-the-address-bar), the mouse buttons and keys first go through the open tab's pages, and once the tab has none left that way, through the places you were before. The title bar's **‹** and **›** always go through places; the tab's own back and forward are on the Browser's address bar.
