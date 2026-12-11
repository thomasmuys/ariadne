# Pages

Pages hold your notes, documents and plans. They save as you type: the header says **Editing…** and then **Saved**.

![A page with the icon picker open](/shots/page.png)

## Create and organise pages

- Choose **New page**, type a title and press Enter to start writing.
- **New page ▾** starts a page from a template, such as **Game design doc** or **Daily note**, or one of **Your templates**.
- Drag a page in the sidebar onto another to nest it, or onto its top or bottom edge to reorder it. With a page selected in the tree, **Alt+arrow keys** do the same, **Insert** adds a subpage and **Delete** moves it to the trash.
- **Add icon** in the header gives the page an emoji, shown in the tree, in links and in search.
- The menu above the title moves the page into a [project](/start/projects).

## Write

Type **/** for the block menu: headings, to-do lists, quotes, dividers, tables (`/table`), callouts (`/callout`, or `/warning`; click its icon to switch between note, tip, important, warning and caution), toggles (`/toggle`), [columns](#columns) (`/columns`), code blocks with highlighting (`/code`), [equations](#equations-and-diagrams) (`/math`), [diagrams](#equations-and-diagrams) (`/diagram`), images (`/image`), files (`/file`), videos and link cards (`/embed`), live web pages (`/web`), task lists (`/tasks`), artifacts (`/artifact`) and files from the [File archive](#file-archive) (`/archived`).

- Paste or drop **images** to add them inline.
- Paste or drop **any other file**, up to 25 MB, or pick one with `/file`. A **PDF** shows its pages to scroll through; a web link in it opens in a [browser](/use/browser) tab (or your default browser, if you chose that in [Settings > Browser](/settings/apps#browser)), an email address opens your mail app, and a link to another place in the PDF jumps there. **Sound and video** (MP3, M4A, WAV, OGG, FLAC, MP4, WebM) get a player, and anything else shows as a card with its name and size. **Open** opens the file in its usual app; a program or script is only shown in its folder, so you decide whether to run it. Files are kept in your workspace, so they are in your [backups](/use/backups) and page history. Agents and the assistant can place a file that is already in one of your pages in another page too, with the same viewer or player.
- Paste a **YouTube or Vimeo** link on its own line to play it inline, with its timestamp.
- Paste any other **link** on an empty line to get a card with its title, description and image. Pasted after text, it stays a link; Ctrl+click opens it in a [browser](/use/browser) tab (or your default browser, if you chose that in [Settings > Browser](/settings/apps#browser)).
- Hover a block and drag its **⋮⋮** grip to move it; a heading moves with its section. **Alt+Shift+↑/↓** moves the block under the cursor.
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
- A page lists the pages that link to it under **Linked from** at the bottom.
- To link a file from a project's folder, use **Link in page…** under **Files** on the [project home](/start/projects#files). Clicking its chip opens the file in its usual app.
- Type `/task` and a title to create a task and mention it, or type a task key such as `T-12` followed by a space. Select text and press **Ctrl+Shift+Enter** (or **Make task** on the toolbar) to turn it into a task. Chips show when a task is done.

## Live content in pages

- **Task lists** (`/tasks`) show tasks filtered by status, epic or label, as a list or a board. Press a task's status circle to finish it in the page.
- **Web pages** (`/web`) show a live site, such as your store page, at **Small**, **Medium**, **Large** or **Tall**, picked from the height menu in its header. **Open in tab** opens it in the [browser](/use/browser).
- **Artifacts** are small apps the [assistant](/use/assistant#artifacts) made, such as a calculator. They run sandboxed and **Offline** until you press **Allow web**.

## Comments

Select text and choose **Comment** (or press **Ctrl+Alt+M**), write, and press **Ctrl+Enter**. The passage is highlighted and the **Comments** panel shows the thread. Agents and the assistant can read and answer comments. **Resolve** closes a thread; resolved ones stay under **Resolved**.

## History

**History** in the header lists earlier versions, including the one from before each change an agent or the assistant made. **Compare with now** shows what changed, and **Restore this version** puts it back. Ctrl+Z undoes a restore.

In a database's row, each version keeps the row's [properties](#properties) too: they show above the text, **Compare with now** lists them before its lines, and **Restore this version** puts them back with the text. Changing a property counts as an edit, so it gets a version like typing does. Ctrl+Z takes back the text of a restore; to take back its properties, restore the version saved just before it. Created time, Edited time, Created by, Edited by and ID are not part of a version: they say what happened, so a restore leaves them as they are.

## Templates

Press **Template** on any page to make it a template: it gets a badge in the tree and shows under **New page ▾ › Your templates**. A new page from a template gets fresh copies of the tasks it mentions. Press **Template** again to make it an ordinary page.

## Databases

A database is a page whose subpages are its rows, such as a Recipes page with a page per recipe. Each row is still an ordinary page you can open, write in, link to and search.

![A Recipes database listing its rows](/shots/database.png)

- Press **Database** in the header of a page, or choose **Turn into database** in Ctrl+K. Its subpages become its rows, listed under its title. The notice says how many rows it has, with **Undo**.
- **New row** under the title (or **New row** in Ctrl+K) adds a row and opens it with its title ready to type. Up and Down move between rows, Home and End go to the first and last, and Enter opens one.
- In the sidebar a database is one entry with its number of rows; its rows are not listed there, so a database of thousands of rows keeps the tree short. Drag a page onto it to make the page a row.
- Press **Database** again, or choose **Turn into page**, to make it an ordinary page: its rows show as subpages again, with **Undo**. Turn it back into a database within 30 days and anything it held comes back.
- Moving, trashing and restoring a database takes its rows along, like any page with subpages.

### Properties

Each row of a database has the database's **properties** under its title, such as a recipe's Stage, Minutes and Tags. Every row has the same properties, each with its own value.

![A recipe row with its properties under the title](/shots/row-properties.png)

- **Add a property** at the end of the list asks for a name and a type: **Text**, **Number**, **Select** (one option), **Multi-select** (several), **Status** (Not started, In progress, Done), **Date** (a day or a range, with a time if you like), **Checkbox**, **URL**, **Email** or **Phone**. Ariadne fills in five more types itself: **Created time**, **Edited time**, **Created by**, **Edited by** (you, the assistant or an agent) and **ID** (a number per row, in row order).
- Click a value to change it. From the keyboard, Tab from the title to the properties, move with Up and Down, and press Enter to edit. Typing on a text or number value starts editing it; Enter saves and Escape leaves it as it was. Delete takes a value off, and **Undo** in the notice puts it back. Escape leaves the properties for the page.
- A select, multi-select or status opens a list of its options: type to find one, or type a new name and choose **Create** to add it. A multi-select stays open so you can pick several.
- A date opens a small editor with the start day, **End date** for a range, **Include time** and **Clear**. Days can be typed in words, as in the date picker (`fri`, `14 dec`).
- Numbers can be written as `1,234.5`, `1.234,5` or `50%`. A URL without `https://` gets it, and **Open** next to it opens it in a tab.
- Properties without a value fold away behind **Show empty properties**, so a row shows only what it has.
- Changes show at once in every window, and Ariadne says so when a value can't be kept, such as a number that isn't one.

#### Change a property

Click a property's name, or press Shift+F10 on its value, to open its menu. Every change applies to all rows of the database, and **Undo** in the notice takes it back.

![A property's menu with its name, type and actions](/shots/property-menu.png)

- **Rename**: type the new name at the top and press Enter.
- **Type** changes what the property holds. Values are carried over where they fit: text becomes options (a multi-select splits it at commas) and options become text, numbers become text and text that reads as a number becomes one, and a select's option is kept by a multi-select. When some values can't be kept, Ariadne says how many first and asks before it goes on; **Undo** brings them back. Created time, Edited time, Created by and Edited by keep their type.
- **Format** (for a number) picks plain, with commas, percent, a currency or a progress bar.
- **Duplicate** adds a copy with every row's value right after it.
- **Move up** and **Move down**, or Alt+Up and Alt+Down on a value, change the order. You can also drag a property by its name.
- **Delete** asks for a second press, then takes the property off every row; **Undo** puts it back with its values.

A database can have up to 100 properties; Ariadne says so when you try to add one more. The same changes are in Ctrl+K as **Rename property**, **Change property type**, **Duplicate property**, **Move property up**, **Move property down** and **Delete property**, for the property your keyboard is on.

[Search](/use/search) finds a row by its properties' words too: its options, text, web addresses, emails and phone numbers.

Agents and the [assistant](/use/assistant) work with databases too: they list a database's rows, add rows, change many rows at once and add, change or delete properties. A row reads to them as Markdown that starts with its properties, one `Name: value` line each between `---` lines, and they can change a row by sending those lines back. See [Connect agents over MCP](/reference/mcp) for the tools.

Table, board and calendar views of a database are on their way.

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
