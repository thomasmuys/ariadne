# Pages

Pages hold your notes, documents and plans. They save as you type: the header says **Editing…** and then **Saved**.

![A page with the Page actions menu open](/shots/page.png)

Open **⋯** (Page actions) above the title to see the word count, character count and estimated reading time for the page body. Select text first to count just that passage. Spaces and line breaks count as characters. Reading time assumes about 230 words a minute.

## Create and organise pages

- Choose **New page**, type a title and press Enter to start writing.
- **New page ▾** starts a page from a template, such as **Game design doc** or **Daily note**, or one of **Your templates**.
- Drag a page in the sidebar onto another to nest it, or onto its top or bottom edge to reorder it. With a page selected in the tree, **Alt+arrow keys** do the same, **Insert** adds a subpage and **Delete** moves it to the trash.
- **Add icon** in the header gives the page an emoji, shown in the tree, in links and in search.

Open **⋯** (Page actions) above the title, or right-click a page in the sidebar. With the keyboard, press **Shift+F10** on a page in the tree. **Ctrl+K** offers the same actions for the open page.

- **Duplicate** opens a copy next to the original with “copy” added to its title. It copies all subpages and gives you fresh copies of the tasks mentioned anywhere in the group (up to 50 tasks). If a task appears twice, both mentions point to the same new task.
- **Move to…** lets you search for a page to nest under or a [project](/start/projects) to move to. Choose **No project** to move to the top level outside all projects. The subpages go with it. Use ↑ and ↓ to choose, Enter to move or Esc to cancel.
- **Copy link** copies the page’s address. Paste it in another page to make a link that follows renames.
- **Move to trash** moves the page and its subpages to the [Trash](#trash).

Choose **Undo** in the notice to take back a duplicate, move or trip to the trash in one step. Undoing a duplicate also trashes its new tasks unless you’ve changed them or used them elsewhere. You can ask the assistant or an agent to duplicate or move a page too.

## Write

Type **/** for the block menu: headings, to-do lists, quotes, dividers, tables (`/table`), callouts (`/callout`, or `/warning`; click its icon to switch between note, tip, important, warning and caution), toggles (`/toggle`), [columns](#columns) (`/columns`), code blocks with highlighting (`/code`), [equations](#equations-and-diagrams) (`/math`), [diagrams](#equations-and-diagrams) (`/diagram`), images (`/image`), files (`/file`), videos and link cards (`/embed`), live web pages (`/web`), task lists (`/tasks`), [databases](/use/databases#databases-inside-a-page) (`/database`, `/linked view`), artifacts (`/artifact`) and files from the [File archive](#file-archive) (`/archived`).

- Paste or drop **images** to add them inline.
- Paste or drop **any other file**, up to 25 MB, or pick one with `/file`. A **PDF** shows its pages to scroll through; a web link in it opens in a [browser](/use/browser) tab (or your default browser, if you chose that in [Settings > Browser](/settings/apps#browser)), an email address opens your mail app, and a link to another place in the PDF jumps there. **Sound and video** (MP3, M4A, WAV, OGG, FLAC, MP4, WebM) get a player, and anything else shows as a card with its name and size. **Open** opens the file in its usual app; a program or script is only shown in its folder, so you decide whether to run it. Files are kept in your workspace, so they are in your [backups](/use/backups) and page history. Agents and the assistant can place a file that is already in one of your pages in another page too, with the same viewer or player.
- Paste a **YouTube or Vimeo** link on its own line to play it inline, with its timestamp.
- Paste any other **link** on an empty line to get a card with its title, description and image. Pasted after text, it stays a link; Ctrl+click opens it in a [browser](/use/browser) tab (or your default browser, if you chose that in [Settings > Browser](/settings/apps#browser)).
- Hover a block and drag its **⋮⋮** grip to move it; a heading moves with its section. The grip stays while you move the mouse left to it, and follows the block at the mouse's height in the margin. Click the grip to select the block, so you can copy, delete or move it with the keyboard. **Alt+Shift+↑/↓** moves the block under the cursor.
- A **code block** guesses its language. To set one, use the language menu at its top right (it shows **Auto** until you pick), then type a language's first letters to jump to it. To leave a code block, type ` ``` ` on its own last line and press Enter, as you would in Markdown: the ` ``` ` goes and you carry on in a new line below. **Ctrl+Z** brings it back.
- In a table, Tab moves between cells, and the toolbar above it adds and removes rows and columns.

## Equations and diagrams

Write maths in TeX, the notation LaTeX uses, and Ariadne draws it as you go.

![A page with equations in a line and on their own line, and a flowchart drawn from Mermaid](/shots/page-math.png)

- **Inside a line:** type the equation between dollar signs, for example `$E = mc^2$`, or press **Ctrl+Shift+E** (with text selected, that text becomes the equation). A price like $5 stays text, because the closing dollar must follow a character that isn't a space. If a dollar turns into an equation you didn't mean, press **Backspace** right away to get your text back.
- **On its own line:** type **/math**, or `$$` and a space on an empty line.
- **Edit:** click an equation, or select it and press **Enter**. The TeX opens below it and the drawing follows each key. **Enter** finishes (in a block equation **Shift+Enter** starts a new line), and **Escape** leaves the equation selected. An equation you leave empty goes away.
- A mistake in the TeX shows in red with what's wrong, and your text stays as you wrote it.
- In Markdown, which agents read and write, a dollar sign that is text is written `\$`, so prices never turn into equations.

A **diagram** is a code block set to **Mermaid diagram**: type **/diagram**, or pick Mermaid diagram from a code block's language menu. Write a flowchart, sequence, state, class, Gantt or other diagram in [Mermaid](https://mermaid.js.org/intro/syntax-reference.html), and the picture replaces the code when you click away. Click the picture, or arrow into it from the line above or below, to see the code again. If the code has a mistake, the code stays open with the message below it.

Equations and diagrams draw without the internet, follow the light or dark theme, and are kept in your page's Markdown as `$…$`, `$$` lines and ` ```mermaid ` blocks, so agents and the assistant read and write them too. Search finds an equation by its TeX. To keep the app fast, an equation can be up to 4,000 characters and a diagram up to 20,000 characters and 500 links.

## Columns

Put blocks side by side, for a short list beside a picture or two plans to compare.

![A page with two columns: a packing list beside a budget](/shots/page-columns.png)

- Type `/columns` and pick **2 columns** or **3 columns**. The line you were on goes in the first column, and the cursor stays in it.
- Drag a block's **⋮⋮** grip to the right or left edge of another block: a blue upright line shows where it lands, and the two become columns. Drop it beside a block that is already in a column to add a column there (up to five). Dropped on the middle of a block, it moves up or down as usual, into a column too.
- Columns hold any block: text, lists, images, tables, callouts and more.
- Drag the gap between two columns to make one wider. With the keyboard, press **Tab** to reach the gap's handle and use **←** and **→**; **Esc** goes back to your text.
- **Alt+Shift+→** and **Alt+Shift+←** move the block the cursor is in to the next column. In the first or last column, the block gets a column of its own at that edge. On a block that is not in a column, they put it beside the block above it.
- **Alt+Shift+↑** on a column's first block, or **Alt+Shift+↓** on its last, moves the block out of the columns.
- Press **Backspace** in an empty column to remove it. When only one column is left, its blocks turn back into normal blocks. **Ctrl+Z** brings the columns back.

In a narrow window, or with a side panel open, the columns show one under the other, in order.

Agents read columns as their blocks one after another, between `<!-- columns -->` and `<!-- /columns -->` comments, and can write them the same way.

## Format text

Select some text and a toolbar appears above it. It works the same in a task's description.

- **Ask AI** comes first: see [Rewrite with Ask AI](#rewrite-with-ask-ai).
- **B**, **I** and **S** make the text bold, italic or struck through. The next buttons make it inline code or highlight it, and a pressed button means the text already has it.
- **Link** opens an address field: paste or type an address, such as `example.com` or a mail address, and press Enter or **Apply**. With the cursor in a link, **Link** changes its address, and **Remove link** takes it off.
- **Turn into** makes the line text, a heading, a bulleted, numbered or to-do list, or a quote.
- In a page, **Make task** and **Comment** sit at the end.

Point at a button to see its key, such as **Ctrl+B** for bold or **Ctrl+Shift+K** for a link. To reach the toolbar from the keyboard, press **Alt+F10**, move along it with the arrow keys, and press **Esc** to go back to your text.

See [Keyboard shortcuts](/reference/shortcuts#writing-in-a-page) for every formatting key.

## Rewrite with Ask AI

Select some text in a page or a task's description and choose **Ask AI** on the toolbar, press **Ctrl+Shift+J** (⌘⇧J on macOS), or pick **Ask AI to rewrite the selected text** in Ctrl+K. A menu opens under the text:

- **Improve writing**, **Fix spelling and grammar**, **Make shorter**, **Make longer** and **Simplify language**.
- **Change tone…** to make it **Professional**, **Casual**, **Friendly** or **Confident**.
- **Translate to…** and a language. Type to find one, or type any other language and press Enter. The language you used last comes first.
- Or type what you want in your own words, such as `turn this into a bulleted list`, and press Enter.

Use the arrow keys and Enter, or click. The text you selected stays marked while you work.

The suggestion streams in under your text, formatted as the page will show it. Nothing in the page changes until you choose:

![A suggestion under the selected text, with Replace, Insert below, Try again and Discard](/shots/ask-ai.png)

- **Replace** puts the suggestion in place of your text. **Ctrl+Z** takes it back in one step, and in a page, [History](#history) shows it as the assistant's change.
- **Insert below** keeps your text and adds the suggestion after it.
- **Try again** asks for another suggestion.
- **Discard**, or **Esc** (in the suggestion or in your text), closes it and leaves your text as it was.

If you change or delete the marked text before you choose, **Replace** goes away and the suggestion can still go below.

To change the suggestion, type what to change in **Tell the AI what to change…**, such as `warmer` or `one sentence`, and press Enter. **Stop** ends a suggestion early and keeps what was written so far.

Ask AI uses the [AI model](/start/projects#choose-a-project-s-ai-model) of the page's or task's project and signs in as that project's [identity](/settings/ai#identities). Outside a project, or when the project has no model, it uses the default in [Settings › AI](/settings/ai). When the model can't answer (Claude Code isn't signed in, or the local model server isn't running), the suggestion says why. Leaving the page or task, or switching to another view, stops it.

## Find and replace

Press **Ctrl+F** in a page or a task's description to find text in it. A find bar opens above the text, every match is highlighted and the bar shows which one you are on, such as **2 of 14**. Capital letters don't matter. If you selected some text first, that is what it looks for.

![The find bar above a page, with every match highlighted](/shots/page-find.png)

- **Enter** or the down arrow goes to the next match, **Shift+Enter** or the up arrow to the one before.
- **Ctrl+H** (⌘⌥F on macOS) or **Replace** on the bar adds a **Replace with** field. **Replace** (or Enter in that field) changes the current match and moves to the next; **Replace all** changes every match at once. **Ctrl+Z** takes back a whole **Replace all** in one step.
- **Esc** closes the bar and selects the match you were on, so you can keep typing there.

The highlights only show while the bar is open; they are never saved in the page.

## Outline

**Outline** in a page's header lists the page's headings in a slim column to the right of the page. Click one to jump to it; the heading of the part you are reading is marked as you scroll. Headings in [columns](#columns) are listed column by column; headings inside a toggle or a callout are left out. The column stays open for every page until you click **Outline** again, and it follows your edits as you type.

![The outline beside a long page, with the section on screen marked](/shots/page-outline.png)

In a narrow window, or with a side panel open, there is no room beside the page: **Outline** then opens the list over the page instead. Pick a heading, or press **Esc**, to close it. The arrow keys move through the list.

## Link pages, tasks and conversations

- Type `[[` and part of a title to link a page or an assistant conversation. The chip follows renames.
- A page lists the pages that link to it under **Linked from** at the bottom: see [Backlinks](#backlinks).
- To link a file from a project's folder, use **Link in page…** under **Files** on the [project home](/start/projects#files). Clicking its chip opens the file in its usual app.
- Type `/task` and a title to create a task and mention it, or type a task key such as `T-12` followed by a space. Select text and press **Ctrl+Shift+Enter** (or **Make task** on the toolbar) to turn it into a task. Chips show when a task is done.

## Backlinks

At the bottom of every page, **Linked from** lists the pages that link to it. Under each page you see the sentence around each link, with the link highlighted. Click the page's name to open it at the top, or click a sentence to open the page with that link selected.

**Unlinked mentions** lists the pages whose text names this page's title, as whole words, without linking to it. Click the heading to open or fold the list; it stays the way you left it for every page. Press **Link** beside a sentence to turn that mention into a link to this page. To take it back, press **Undo** in the notice, or **Ctrl+Z** while you are still in the list. Text in code blocks is left out, and the list shows the first 50 pages.

![Linked from with the sentences around each link, and Unlinked mentions open below it](/shots/backlinks.png)

Both lists follow changes as you and the assistant write, in every window. **Show unlinked mentions** in **Ctrl+K** opens the list from the keyboard.

## Live content in pages

- **Task lists** (`/tasks`) show tasks filtered by status, epic or label, as a list or a board. Press a task's status circle to finish it in the page.
- **Databases** (`/database`) and **linked views** (`/linked view`) show a database's rows in the page, as a table, board, list, gallery, calendar or timeline. See [Databases inside a page](/use/databases#databases-inside-a-page).
- **Web pages** (`/web`) show a live site, such as your store page, at **Small**, **Medium**, **Large** or **Tall**, picked from the height menu in its header. **Open in tab** opens it in the [browser](/use/browser).
- **Artifacts** are small apps the [assistant](/use/assistant#artifacts) made, such as a calculator. They run sandboxed and **Offline** until you press **Allow web**.

## Comments

Select text and choose **Comment** (or press **Ctrl+Alt+M**), write, and press **Ctrl+Enter**. The passage is highlighted and the **Comments** panel shows the thread. Agents and the assistant can read and answer comments. **Resolve** closes a thread; resolved ones stay under **Resolved**.

## History

**History** in the header lists earlier versions, including the one from before each change an agent or the assistant made. **Compare with now** shows what changed, and **Restore this version** puts it back. Ctrl+Z undoes a restore.

In a database's row, each version keeps the row's [properties](/use/databases#properties) too: they show above the text, **Compare with now** lists them before its lines, and **Restore this version** puts them back with the text. Changing a property counts as an edit, so it gets a version like typing does. Ctrl+Z takes back the text of a restore; to take back its properties, restore the version saved just before it. Created time, Edited time, Created by, Edited by and ID are not part of a version: they say what happened, so a restore leaves them as they are.

## Templates

Press **Template** on any page to make it a template: it gets a badge in the tree and shows under **New page ▾ › Your templates**. A new page from a template gets fresh copies of the tasks it mentions. Press **Template** again to make it an ordinary page.

## Databases

A page can be a database: its subpages become its rows, shown as a table with a column per property. See [Databases](/use/databases).

## Trash

Press the trash can on a page's row (**Move to trash**), or **Delete** in the tree, to move it and its subpages to the **Trash** at the bottom of the sidebar. Trashed pages stay 30 days. **Restore** puts a page back where it was, with its history; **Delete forever** and **Empty trash** ask once more before removing them for good. [Deleted tasks](/use/tasks#delete-and-restore-tasks) wait in the same Trash, with their key before their title, and **Empty trash** removes them too.

## File archive

A file you take out of every page stays in your workspace. Once nothing uses it any more (no page, also none in the trash, no saved version, task or conversation), it shows up in the **File archive**. Ariadne never deletes a file there on its own.

![The File archive with two pictures no page uses](/shots/file-archive.png)

Open it with **File archive** under the Trash at the bottom of the sidebar, or **Open File archive** in the command palette. Each file shows a preview or its type, its size and when it was added. Files there have no name any more, since names live in the pages.

- **Open** opens the file with its app.
- To put a file back, type **/archived** in a page and pick it.
- **Delete forever** removes a file for good, and **Delete all forever** every file listed; both ask once more. The file is erased from your workspace, which gets smaller. Backups made before still hold it until they are replaced, after seven days, and a copy you opened with **Open** stays in the app's own folder until Ariadne next starts. While a backup is running, Delete forever says so and deletes nothing: try again once the backup has finished.
- A file you pasted again a few minutes ago doesn't show up, in case a page is about to use it. Undo in a page can't bring back a picture whose file you deleted for good.
