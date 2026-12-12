# Tasks and boards

Choose **Tasks** in the sidebar. Each task gets a key such as `T-12`, which you can type in search, in pages and in commit messages. With a project chosen in the project rail, you see and add only that project's tasks.

## Add and edit tasks

Type a title in **Add a task** and press Enter. Words in it can set the task's due date, reminder, project and priority as you type; see [Dates, projects and priority as you type](#dates-projects-and-priority-as-you-type). Click a title to rename it. Each row starts with the task's status as a circle: grey for **To do**, amber for **Doing** and an indigo tick for **Done**. Click it to pick another status, or press **Space** on it to finish the task, or open a finished one again. After the title come its priority, as bars beside the word (from **Low** to **Urgent**), its due date as a small pill such as **16 Dec**, and **+ Label**. A due date in the past turns red. Each group, in the list and on the board, shows its count and a **+** that starts a task in it: type its title in **Add a task** and press Enter, and the task gets that group's status, priority, label or other value.

### Pick a due date

Click a task's due date, or Tab to it and start typing, to open its date picker. Type the same words **Add a task** reads, such as `fri`, `in 3 days`, `14 dec` or `next month`: the line under the box says the day they mean, and Enter sets it. Or pick **Today**, **Tomorrow**, **Next week** (its Monday) or **No date**, or a day in the month. **↓** moves from the box into the month, where the arrow keys move by a day or a week and **Page Up** and **Page Down** by a month; **Esc** closes it without a change. **Delete** on a due date takes it off. Dates show in your system's language and format. Your own date fields, a sprint's days and a time entry's day use the same picker.

![A task's date picker reading “in 3 days” as Monday 14 December, with Today, Tomorrow, Next week, No date and the month below](/shots/date-picker.png)

Click a task's key to open it. There you can write a **Description**, set its fields and type, add subtasks, mark which tasks block it, see where it is **Mentioned in**, and follow its agent runs and code. Ctrl+click a web link in the description to open it in a [browser](/use/browser) tab.

To plan a task for today, press **Ctrl+T** on it, press **Today** at the top of the open task, or drag it onto **Today** in the sidebar. See [Today](/use/home#today).

## Dates, projects and priority as you type

In **Add a task**, the capture box on Home and quick capture (as a **Task**), a few words set the new task's fields. Each shows as a chip under the box, and the words leave the title. Typing `Call Jonas tomorrow #Cave Game !high` adds **Call Jonas**, due tomorrow, in Cave Game, with High priority.

![Add a task with chips for the due date, project and priority read from its words](/shots/task-words.png)

| Type                                                               | Sets                                                                                  |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `today`, `tomorrow`, `fri` or `friday`, `next week`, `next friday` | The due date (a weekday is the next one)                                              |
| `in 3 days`, `in 2 weeks`, `next month`                            | The due date                                                                          |
| `14 dec`, `dec 14`, `14 dec 2027`, `2027-01-31`                    | The due date (without a year, the next 14 Dec)                                        |
| `14:00`, `9:30`, `2pm`, `at 2:30pm`                                | A reminder at that time on the due date, or today (tomorrow once the time has passed) |
| `#` and a project's name, such as `#Cave Game`                     | The project                                                                           |
| `!low`, `!medium`, `!high`, `!urgent`                              | The priority                                                                          |

`on`, `by` and `due` before a date go with it: `Send the report by friday` adds **Send the report**. `sun`, `wed` and `sat` count only after one of them (`on sat`), so `Buy sun cream` stays as it is.

Each kind is read once, from the first words that fit. Press a chip to take it off: its words stay in the title until you change them. A time that has already passed on today's due date stays in the title too, rather than reminding you at once. A box with only such words (just `tomorrow`) saves them as the title.

## Delete and restore tasks

Press the trash icon on a task's row (it shows when you point at the row), then **Delete?** to confirm, to move it and its subtasks to the **Trash** at the bottom of the sidebar. Right after, a notice offers **Undo**, and **Ctrl+Z** in the task view does the same while it shows: the task comes back where it was. Trashed tasks stay 30 days, listed with their key next to deleted pages. **Restore** puts a task back in its status at its old place, under its parent if that still exists, with its description, labels, properties, blocking links and time entries; a label, field or blocking task you deleted meanwhile stays gone. **Delete forever** and **Empty trash** ask once more before removing them for good. Agents can move tasks to the trash too, but only you can empty it.

## Layouts

The switch under the title changes the layout. Each project remembers the one you used.

- **List**: tasks in groups, by status unless you choose otherwise under **Display**, with full titles. Rows run the full width of the view with a thin line between them, and each group's name heads it on a shaded band. Press a task's status circle to change its status.
- **Board**: a column per status, each a shaded well with its cards raised on it. Drag cards between and within columns, or Tab to a card and use **Alt+arrow keys**. **Grouping: Epic** under **Display** puts each epic in its own row.
- **Table**: a row per task and a column per field, which works like a [database's table](/use/databases#the-table). See [The table](#the-table).
- **Calendar**: tasks on their due dates by **Month** or **Week**, with **Previous**, **Next** and **Today**. Drag a task to another day or onto **No date**, or Tab to it and use **Alt+arrow keys** (a day, or a week with Up and Down). After a move, **Undo** in the message at the bottom puts it back. Events from your [calendars](/use/calendars) show beside them.

## Group and order the list

**Display**, at the right of the toolbar, sets how the list and board show tasks:

- **Grouping** groups the list by **Status**, **Priority**, **Project**, **Label**, **Epic**, **Sprint**, **Due date** or one of your own choice fields (such as **Engine**), or **No grouping** for one plain list. A task with several labels shows under each of them. Due dates fall into **Overdue**, **Today**, **This week**, **Later**, **Past** (finished tasks that were due before today) and **No due date**. On the board, **Grouping** puts each epic in its own row, or not.
- **Ordering** orders the tasks in each group: **Manual order** (the order you drag them in), **Priority**, **Due date**, **Created** (newest first), **Updated** (latest first), **Title** or one of your own fields.
- **Show empty groups** shows groups with no tasks in them, so you can drop or add a task there.

Click a group's name to fold it, and again to show it; each grouping remembers which groups you folded, and so does each saved view. **J** and **K** skip folded groups. **Ctrl+K** has **Fold every group**, **Show every group**, **Group tasks by…**, **Order tasks by…** and **Display options** too.

Drag a task by its key onto another group to give it that group's value: drop it on **High** to make it high priority, on a label to swap the label it was under for that one (on **No labels** to take every label off), on a sprint, an epic, a project or a choice to move it there. A subtask moves with its parent, so drag the parent to another project or epic. Dropped on **Today** it is due today, and on **No due date** its date goes. **Ctrl+Z** takes back a priority, due date or project you changed this way. Groups that name no single value, such as **Overdue** or a closed sprint, don't take tasks. Grouped by status in **Manual order**, a task also lands where you drop it.

![The task list grouped by priority, with the Display menu open](/shots/task-display.png)

## The table

The table shows each task's title, then its **Key**, **Status**, **Priority**, **Due** date, **Labels**, **Type**, **Epic** and **Progress**, and a column for each of the project's [properties](#properties). **Sprint**, **Created** and **Updated** are there too, hidden until you show them. It works like a [database's table](/use/databases#the-table):

![The task table with Key, Status, Priority, Due and Labels columns](/shots/task-table.png)

- Click a cell to change it: a menu for a status, priority, label, epic, sprint or choice, a calendar for a date, and a box to type in for text and numbers. **Labels** can make a new label from its menu. **F2** renames the task, **Enter** on its title or key opens it, and **Delete** clears a cell, with **Undo** in the notice. **Due** is one day: a range or a time keeps only its first day. Ariadne sets **Key**, **Progress**, **Created** and **Updated** itself, and a subtask takes its epic from its parent.
- Click a column's heading to sort by it, **Sort ascending** or **Sort descending**; the sorted column shows an arrow, and **Remove sort** in its menu goes back to the board's order. The same menu hides the column or moves it, and for a property of your own it renames it, changes its type or deletes it.
- Drag a heading to move the column, and drag its right edge to make it wider. The footer under each column can total it: point at it and press **Calculate**.
- **Display** has **Wrap long text** and **Properties shown**, where you tick the columns to show.
- With **All projects** chosen, a task's row leaves the columns of other projects' properties empty.

The table keeps its columns, widths, sort and totals for next time, and each [saved view](#filter-and-save-views) keeps its own. **New task** under the table adds a task with its title ready to type.

## Change several tasks at once

In the list, the table or the board, hold Ctrl (⌘ on macOS) and click tasks to select them (in the table, tick a row's box), or click one and Shift-click another to select every task between them. **Ctrl+A** selects every task shown, and **Esc** clears the selection. With the keyboard, move to a task with **J** and **K** and press **X** (or **Shift+Space**).

A bar at the bottom shows how many tasks are selected. Use it to set their **Status**, **Priority**, **Due date** (pick a day or type one in words), **Project**, to add or take off a **Label**, or to add them to [Today](/use/home#today) or remove them, all at once. **Undo** (or **Ctrl+Z**) puts back what the last change set, as long as the tasks stay selected; a field you changed again since stays as you left it. **Delete** moves the selected tasks to the [Trash](#delete-and-restore-tasks) once you press it again, with an **Undo** right after. The calendar has no selection.

## Work from the keyboard

In the list, the board or the table, press **J** and **K** to move from task to task (the arrow keys do the same on a task's key), and **Enter** to open the one you are on, with its title ready to edit (press **Enter** again to write in its text). **Esc** brings you back to the list, on the same task.

On a task, a letter opens a small menu to change it: **S** for its status, **P** its priority, **D** its due date, **L** its labels and **M** its project. Type a few letters to find a choice, use ↑ and ↓, and press **Enter**; **Esc** closes the menu without a change. **D** opens the task's date picker, where you can type a day in words, such as _fri_, _next week_, _in 3 days_ or _14 dec_. **Ctrl+Z** puts back what the last status, priority, label or project change set.

![The priority menu that P opens on a task, with No priority checked](/shots/task-keys.png)

**X** selects the task, so you can pick several and change them all at once: with tasks selected, the same letters change every one of them. **Ctrl+K** on a task lists these actions too, with their keys.

The keys don't work while you type in a field, such as a task's title. See every key in [Keyboard shortcuts](/reference/shortcuts#tasks).

## Filter and save views

**Filter** opens the filters: priority, due date, label, epic, sprint and your own fields. The button shows how many are on, and each one in use shows as a chip beside it, such as **Priority: Urgent**. Click a chip to remove that filter, or **Clear** to remove them all. Filters are kept when you restart.

**Save view** stores the layout, filters, grouping, ordering and columns as a tab, such as "Bugs this sprint". When you change a saved view, its tab says **Edited**: **Save changes** keeps it and **Revert** goes back.

## Epics and subtasks

Open a task and set **Type** to **Epic**, then type tasks under **Tasks** to make them its subtasks. The epic shows a progress bar and a count such as `2/4`. When you finish an epic that still has open tasks, Ariadne asks whether to finish them too.

## Blocking tasks

When one task can't start until another is done, open it and use **Blocking**. Under **Blocked by**, pick the task it waits for; under **Blocks**, pick the tasks that wait for it. The menus list the other tasks of the same project. Click a task's name to open it, or × to remove the link. Ariadne won't let a task block itself, or a task that already blocks it.

While any task it waits for isn't done, the task shows a red **Blocked** mark in the list, on the board and after its title in the table. Point at the mark to see what it waits for. The mark goes away once those tasks are done.

Agents can read and set these links too.

## Repeating tasks

For chores like a weekly playtest, open the task and pick how it comes back under **Repeat**: **Daily**, **Every weekday** (Monday to Friday), **Weekly**, **Monthly** or **Every few days**. For **Weekly**, click the days it falls on, such as **Mon** and **Thu**; for **Every few days**, type how many days. **Count from** says where the next date is counted from: the task's **Due date**, or the **Day it’s done**. Pick **Doesn’t repeat** to stop.

When you mark a repeating task done, anywhere tasks show, its next copy appears at the end of **To do** with the next due date. The copy keeps the title, description, labels, priority, project and properties, and carries the repeat on, so the finished one no longer repeats. Counted from the due date, a task you finish late moves on to the first date after today, so the copy isn't overdue already. A monthly task due on the 31st falls on the last day of shorter months and goes back to the 31st after them. A repeating subtask's copy stays inside the same parent.

A small repeat icon marks a repeating task in the list, on the board and after its title in the table. Point at it to see how it repeats. Agents and the assistant can set and stop a repeat too, and undoing the assistant's change also removes a copy it made.

## Reminders

To hear about a task at a set time, open it and pick a time under **Remind me**: **In 1 hour**, **This evening** at 18:00 (offered until 17:00), **Tomorrow** at 9:00 or **Next Monday** at 9:00. For any other time, pick **Pick a date and time…**: a calendar opens for the day (type words like `fri` or pick one), then the time box takes what you type, such as `16:30`, `930` or `4:30pm`, and Enter sets the reminder. Leaving both boxes sets it too, and **Esc** closes them without a change. **Remind me** then shows when the reminder is set; pick **No reminder** to remove it.

At that time Ariadne shows a desktop notification with the task's key and title. Click it to open the task. A reminder that comes due while Ariadne is closed shows once when you open it again. A reminder fires once and then clears, a task already done gets none, and the next copy of a repeating task starts without one. Reminders follow the same switch as agent run notifications, in [Settings › General › Notifications](/settings/general#notifications): with it off, or on a system that can't show notifications, a reminder still clears at its time without one.

## Sprints

**Sprints** at the top right plans sprints with **Add sprint**. Set a task's **Sprint** when it is open, and filter by **Current sprint** or **Backlog** (tasks in no sprint). **Close sprint…** moves unfinished tasks to a new sprint or the backlog.

## Properties

A project's tasks can have properties of your own, every kind a [database](/use/databases) has: text, a number, a select or multi-select (such as an **Engine** of Unity or Godot), a status, a date (a day or a range, with or without a time), a checkbox, a URL, an email, a phone, a person, and a relation to other tasks, pages or a database's rows. Ariadne also works some out for you, as on a database row: a **Rollup** over a relation, a **Formula**, the created or edited time, **Created by** and **Edited by** (you, the assistant or an agent, from the task's activity), and an **ID**, which is the number in the task's key (12 for T-12).

A relation to a database's rows or to a project's tasks can show on the other side too (see [Link rows, tasks and pages](/use/databases#link-rows-tasks-and-pages)): link a task to a release and the release lists the task, and the other way round. A rollup on a database over a project's tasks can read any of their properties, such as the sum of their **Points**.

![An open task's properties under its fields: points, a formula that doubles them, its ID, who made it, a release linked both ways, another task and a rollup of that task's points](/shots/task-properties.png)

They show on the open task under its own fields, as on a database row's page. Click a value, or Tab to the properties and press **↑** and **↓** to move and **Enter** to change one; **Delete** clears it, with **Undo** in the notice. Empty properties fold away behind **Show empty properties**. **Add a property** at the end adds one to every task of the project. Click a property's name (or press **Shift+F10** on its value) to rename it, change its type, duplicate it, move it or delete it; changing the type or deleting says what it will do and offers **Undo**. **Ctrl+K** has the same actions: **Add a property**, **Show or hide empty properties**, and rename, change the type of, duplicate, move or delete the property you are on. While Ariadne reconnects to its background service, the properties show but can't be changed. A task in no project has no properties.

Every kind shows as a column in [the table](#the-table). **Fields** at the top right also adds and edits text, number, choice and date properties; those four also show under **Filter** and in the Display menu's grouping and ordering. A task that moves to another project leaves the old project's values behind.

Agents set every kind you fill in by name and read them all, worked-out ones included, as they do on database rows (`update_task`, `list_task_fields`, `read_task`), and add properties to a project's tasks with `add_property`.

## Time tracking

In an open task, **Start timer** starts counting; the window title shows the running task. **Stop timer** records the entry, and **Add time** adds one by hand: type its times as `9`, `930`, `14:30` or `2pm`, or press **↑** and **↓** to move a quarter of an hour (with **Shift**, an hour). Starting another task's timer stops the first. The task's **Total** adds it all up.

## Code

When a project has a linked Git folder, commits whose message mentions a task's key (`Fix the jump T-3`) show under **Code** on that task, with their short hash, author and time. With the [GitHub CLI](https://cli.github.com/) signed in (`gh auth login`), pull requests whose title has the key show there too.

## Activity

![An open task's Activity: an agent's four changes in one entry, then your priority change and the task's creation](/shots/task-activity.png)

At the bottom of an open task, **Activity** lists what happened to it, newest first: when it was made, renamed or moved, and each change to its priority, due date, project, sprint, labels, type, parent, blocking links, repeat and properties, with who did it and when. **You** are you, **The assistant** is the chat, and an agent run shows its agent's name, such as **Claude Code**; click the name to open the run. Hover a time to see the exact date.

One action makes one entry, however many fields it changed: a change to several tasks at once, an undo, a restore from the trash and a repeating task's next copy each add one line per task. When you finish a repeating task, its activity names the next copy, and the copy's names the task it repeats. Changes from your other windows, the assistant and agents show up while the task is open. The latest 50 entries load first; scroll down, or press **Show older activity**, for the rest.

Agents and the assistant can read a task's activity too, with the `read_task_activity` tool. Tasks keep their activity from this version on; older changes aren't listed.

### Comments

![A comment being written under Activity, above your earlier comment and an agent's](/shots/task-comments.png)

To discuss a task, write in the box under **Activity** and press **Comment**, or Ctrl+Enter. A comment takes the same formatting as a page: bold, lists, links, `[[` to link a page and `/task` or a key like `T-12` to mention a task. Press Ctrl+Alt+M anywhere in an open task to jump to the box, or run **Comment on the task** from Ctrl+K. Shift+Enter starts a new line. What you leave in the box stays there, even if you open another task or quit, until you send it.

Comments show in the activity with everything else, newest first. Your own have **Edit** and **Delete**: **Edit** opens the comment in place, **Save** (or Ctrl+Enter) keeps the change and Esc leaves it as it was; an edited comment says **edited**. **Delete** takes its words away and leaves a line saying you wrote a comment that was deleted; **Undo** in the notice brings it back.

Agents and the assistant can comment too, with the `add_task_comment` tool; their comments show their name, and they can change or delete only their own. The assistant's comment shows under its reply with an **Undo**. Search, in Ctrl+K and for agents, finds a task by the words in its comments.

## Plan and track work with AI

Ask the [assistant](/use/assistant) or an agent to “Start a sprint called Launch next week with T-12 and T-13” or “Save a board called Bugs for this sprint with the Bug label”. When you close a sprint, say which sprint should take unfinished tasks. If you leave that out, they return to the backlog.

You can also ask to “Add a Platform field to Game with Windows and Mac as choices”, “Make the Bug label red”, “Start a timer on T-12”, “Stop the timer” or “Log two hours on T-12”. A manual entry ends now unless you give a time.

Use **Undo** under the assistant's reply to take back a change. The assistant can rename labels, sprints and fields. Only you or an agent can delete them. Deleting a field removes its values from every task.

## Agent runs on a task

Under **Agent runs** in an open task, **Start run…** starts an agent with the task's title and description as its prompt. See [Agent runs](/use/agent-runs). A task made from a run's plan lists that run there too, marked **Its plan made this task** (see [Turn a plan into tasks](/use/agent-runs#turn-a-plan-into-tasks)).
