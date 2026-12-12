# Needs you

**Needs you** gathers everything that waits on you from your agents, in every project, so you can answer it in one place without opening each run. The inbox button under **Home** in the project rail opens it and shows how many things wait; **Ctrl+Shift+U** (**⇧⌘U** on a Mac) opens it from anywhere, and so does **Open Needs you** in **Ctrl+K**. The count is the same in every window, and goes down when you answer or decide, not when you only look.

Each project's tile in the rail shows a small dot while something in that project waits on you. Point at the tile to see how many; screen readers say it with the project's name.

![Needs you with a permission prompt chosen beside the list](/shots/needs-you.png)

## What shows up

The list is in groups, most urgent first:

- **Questions and permissions**: an agent asks to use a tool, such as running a command or changing a file.
- **Plans and reviews**: a queued run finished its work on its own branch and waits for your review.
- **Problems**: a run that failed in the last 7 days.

A group shows only while something is in it. Each row shows the project's tile, the run's title, how long it has waited, what kind of answer it needs and one line about it, such as the command an agent wants to run. A dot and bold title mark what you haven't looked at yet.

**Most urgent first** puts the longest wait on top in each group; pick **Newest first** in the menu at the top right for the other way round. Ariadne keeps your choice.

## Ask what’s waiting

Ask the [assistant](/use/assistant) or an agent “What is waiting on me?” or “What needs me in Game?” They can check the list without marking anything read. For a permission prompt they see which tool the agent wants to use, and for a failed run only that it failed. Open the prompt yourself to check the details and decide.

## Filter the list

**Filter** under the title narrows the list by **Project** (or **No project**), **Kind** (**Permission**, **Review ready** or **Failed**) and **Agent** (such as Claude Code or Codex). Each filter in use shows as a chip beside the button: click a chip to remove that filter, or **Clear** to remove them all. Ariadne keeps your filters for the next time you open it.

The filters change only what this list shows: the count on the inbox button and the project dots still count everything that waits. When the filters hide everything, the list says how many items they hide, with **Clear filters**.

An item leaves on its own when it no longer waits: you answered it here or in the run, the run went on, or it stopped. If you are on that item, the next one takes its place.

## Answer in place

Click a row, or move to it with the keys, and it opens beside the list:

- **A permission prompt** shows what the agent wants to run, in full, and the folder it works in. Press **Allow once**, or **Deny**. To tell the agent why, or what to do instead, type it in **Note for Claude if you deny** before you press **Deny**; the agent gets it as the reason. There is no way to allow many prompts at once: each is read before it runs.
- **Work to review** shows the agent's summary, how many files changed (with the first few), and how its last check went. **Open review** shows every change in the run. **Keep branch** keeps the work on its branch, **Open pull request** pushes the branch and opens a pull request, and **Discard** throws the branch away after a second press. **Mark done** takes it out of Needs you and leaves the branch as it is.
- **A run that failed** says why. **Open run** lets you reply to try again; **Mark done** takes it out of Needs you.

**Open run** at the top of every item opens the run itself in [Agent runs](/use/agent-runs).

Opening an item marks it read. Press **U** to mark it unread again, or **Mark all read** at the top for everything the list shows.

**Mark done** says so at the bottom of the window, with **Undo** to bring the item back.

## Act on many at once

Select several items to mark them done, read or unread together:

- Press **X** on a row, or click the box at its left, to select it or unselect it. **Ctrl**-click (**⌘**-click on a Mac) does the same.
- **Shift**-click selects every item from the last one you selected to the one you click.
- **Ctrl+A** (**⌘A**) selects every item the list shows, filters included.

![Three items selected in Needs you, filtered to one project, with the bar on top of the list](/shots/needs-you-selected.png)

A bar on top of the list says how many are selected, with **Mark done** (**E**), **Mark read** or **Mark unread** (**U**) and **Clear** (**Esc**). **Mark done** leaves permission prompts as they are: each one waits for you to allow or deny it, so they are never answered at once. **Undo** in the message that follows brings back everything you just marked done.

## Work from the keyboard

| Keys         | What it does                                |
| ------------ | ------------------------------------------- |
| Ctrl+Shift+U | Open Needs you from anywhere                |
| J K          | Next or previous item                       |
| ↓ ↑          | In the list: next or previous item          |
| A            | Allow once                                  |
| D            | Deny, with the note if you typed one        |
| O            | Open the run                                |
| E            | Mark done (work to review, or a failed run) |
| U            | Mark read or unread                         |
| X            | Select or unselect the item                 |
| Ctrl+A       | Select every item shown                     |
| Esc          | Clear the selection, then back to the list  |

With items selected, **E** and **U** act on all of them. The keys also show in the buttons' tooltips and in the shortcut sheet (**Ctrl+/**).

## When Ariadne is away

While Ariadne reconnects to its background service, the list stays as it was and says **Reconnecting…**; the answer buttons wait until it is back. Nothing is lost when you quit: what waits is still there when you start Ariadne again.

## In a narrow window

When the window is narrow, the list fills the view. Opening an item shows it alone, with **← Needs you** and the count at the top to go back; **Esc** does the same.
