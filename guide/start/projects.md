# Projects

A project groups pages, tasks, saved task views and agent runs around one goal, and can link to folders on your computer.

## Create a project

1. Choose **Projects** in the sidebar.
2. Type a name, such as "Ember Run", and press Enter.
3. Click the icon box and type an emoji to give it an icon.

## Link folders

Choose **Link folder…** under a project and pick a folder, such as your game's repository. A project can have several. Linked folders are where [agent runs](/use/agent-runs) work, and agents started in one of those folders see only that project's pages and tasks. Commits and pull requests that mention a task's key (`T-3`) show on that task; see [Tasks › Code](/use/tasks#code).

## Choose a project's AI model

Under each project, **AI model** picks the model the assistant and Mail start with while that project is chosen. Models are listed under the connection they run through, such as **Claude Code**. Projects without one use the default in [Settings › AI](/settings/ai).

## Switch projects

Use the switcher at the top of the sidebar. With a project chosen, the sidebar shows only its pages, Tasks only its tasks, and new pages and tasks join it. **All projects** shows everything. Ariadne reopens on the project you used last.

To move a page into a project, open it and pick the project in the menu above its title.

## Project home

With a project chosen, **Project home** in the sidebar shows its pages, open tasks, agent runs and the files in its linked folders.

### Files

**Files** on the project home lists each linked folder. Click a folder to open or close it; folders inside are read only when you open them. Ariadne leaves out `.git` and any folder Git ignores (such as `build/` in a typical `.gitignore`), and never changes anything in your folders from here.

- Type in **Find a file by name** to search every linked folder at once. Each match shows the folder it is in. In a Git folder the search skips every file Git ignores, such as `.env`, even though such files still show in the tree. Press Escape to go back to the folders.
- Click a file to open it in its usual app. A program or script (such as `.exe`, `.bat` or `.sh`) is only shown in its folder, so you decide whether to run it.
- Point at a file (or move to it with Tab) for **Show in folder**, which shows it in your file manager, and **Link in page…**, which lists the project's pages. Pick one and Ariadne adds a chip for the file at the end of that page and opens it. Clicking the chip opens the file, as long as it is still in one of your projects' folders.
- **Show in file manager** next to a linked folder opens the whole folder, and **Link folder…** links another.

## The Ariadne project

If you have a copy of Ariadne's own source, **Improve Ariadne** adds a built-in Ariadne project with its docs as pages. See [Improve Ariadne](/use/agent-runs#improve-ariadne).
