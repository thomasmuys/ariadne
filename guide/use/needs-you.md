# Needs you

**Needs you** gathers everything that waits on you from your agents, in every project, so you can answer it in one place without opening each run. The inbox button under **Home** in the project rail opens it and shows how many things wait; **Ctrl+Shift+U** (**⇧⌘U** on a Mac) opens it from anywhere, and so does **Open Needs you** in **Ctrl+K**. The count is the same in every window, and goes down when you answer or decide, not when you only look.

![Needs you with a permission prompt chosen beside the list](/shots/needs-you.png)

## What shows up

The list is in groups, most urgent first:

- **Questions and permissions**: an agent asks to use a tool, such as running a command or changing a file.
- **Plans and reviews**: a queued run finished its work on its own branch and waits for your review.
- **Problems**: a run that failed in the last 7 days.

A group shows only while something is in it. Each row shows the project's tile, the run's title, how long it has waited, what kind of answer it needs and one line about it, such as the command an agent wants to run. A dot and bold title mark what you haven't looked at yet.

**Most urgent first** puts the longest wait on top in each group; pick **Newest first** in the menu at the top right for the other way round. Ariadne keeps your choice.

An item leaves on its own when it no longer waits: you answered it here or in the run, the run went on, or it stopped. If you are on that item, the next one takes its place.

## Answer in place

Click a row, or move to it with the keys, and it opens beside the list:

- **A permission prompt** shows what the agent wants to run, in full, and the folder it works in. Press **Allow once**, or **Deny**. To tell the agent why, or what to do instead, type it in **Note for Claude if you deny** before you press **Deny**; the agent gets it as the reason. There is no way to allow many prompts at once: each is read before it runs.
- **Work to review** shows the agent's summary, how many files changed (with the first few), and how its last check went. **Open review** shows every change in the run. **Keep branch** keeps the work on its branch, **Open pull request** pushes the branch and opens a pull request, and **Discard** throws the branch away after a second press. **Mark done** takes it out of Needs you and leaves the branch as it is.
- **A run that failed** says why. **Open run** lets you reply to try again; **Mark done** takes it out of Needs you.

**Open run** at the top of every item opens the run itself in [Agent runs](/use/agent-runs).

Opening an item marks it read. Press **U** to mark it unread again, or **Mark all read** at the top for everything in the list.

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
| Esc          | Back to the list                            |

The keys also show in the buttons' tooltips and in the shortcut sheet (**Ctrl+/**).

## When Ariadne is away

While Ariadne reconnects to its background service, the list stays as it was and says **Reconnecting…**; the answer buttons wait until it is back. Nothing is lost when you quit: what waits is still there when you start Ariadne again.

## In a narrow window

When the window is narrow, the list fills the view. Opening an item shows it alone, with **← Needs you** and the count at the top to go back; **Esc** does the same.
