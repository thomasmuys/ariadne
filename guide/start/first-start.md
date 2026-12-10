# First start

Ariadne opens on [Home](/use/home). On a new workspace, Home shows a **Get started** checklist with four steps, and an offer to explore Ariadne with sample content first. Each one ticks itself when it is done, and **Hide guide** puts the checklist away for good.

![Home with the Get started checklist](/shots/home.png)

## 1. Create a project

A project keeps the pages, tasks and agent runs of one goal together, such as a game or a website. Choose **Open Projects**, or **+** in the project rail, type a name and press Enter. See [Projects](/start/projects).

## 2. Link a folder

Agent runs work in a project's folder, such as a code repository. In **Projects**, choose **Link folder…** under the project and pick the folder.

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

The narrow **project rail** on the far left has:

- at the top, **Home** and **All projects**;
- your projects as square tiles, pinned ones first (see [Projects](/start/projects#switch-projects)), and **+** to create or edit projects;
- at the bottom, **Hide sidebar** and **Settings**.

The sidebar next to it has:

- the chosen project's name at the top, or **All projects**;
- **New page**, with **▾** for templates;
- **Search** (Ctrl+K), **Assistant** (Ctrl+J), **Today** (Ctrl+D), **Tasks**, **Agent runs**, **Mail** and **Browser**;
- **Project home**, **Favourites** and **Recent** when they have something to show;
- your **Pages** and the **Trash**;
- at the bottom, the connection status.

Press **Ctrl+\\** to hide the sidebar and keep only the rail, and **Ctrl+/** to see every keyboard shortcut.

### Go back and forward

The **back and forward buttons on your mouse** take you to the place you were before, and forward again, as in a web browser: a page, the task list or a task, Home, a project's home, Projects, the assistant, Agent runs, Mail, the Browser or Settings. **Alt+←** and **Alt+→** do the same (**⌘[** and **⌘]** on macOS), and so do **Go back** and **Go forward** in the Ctrl+K search. Ariadne remembers the last 100 places in each window and skips any you deleted since. From a page's **History**, back returns to the page.

In the [Browser](/use/browser#tabs-and-the-address-bar), back and forward first go through the open tab's pages, and once the tab has none left that way, through the places you were before.
