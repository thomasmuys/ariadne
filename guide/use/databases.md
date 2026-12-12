# Databases

A database is a page whose subpages are its rows, such as a Recipes page with a page per recipe. Its rows show as a table under its title, a column per property. Each row is still an ordinary page you can open, write in, link to and search.

![A Recipes database with its views as tabs, a filter on Minutes and a sort](/shots/database.png)

## Make a database

- Press **Database** in the header of a page, or choose **Turn into database** in Ctrl+K. Its subpages become its rows. The notice says how many rows it has, with **Undo**.
- In the sidebar a database is one entry with its number of rows; its rows are not listed there, so a database of thousands of rows keeps the tree short. Drag a page onto it to make the page a row.
- Press **Database** again, or choose **Turn into page**, to make it an ordinary page: its rows show as subpages again, with **Undo**. Turn it back into a database within 30 days and anything it held comes back.
- Moving, trashing and restoring a database takes its rows along, like any page with subpages.

### Duplicate a database

The **⋯** button at the right end of the database's toolbar (**Database options**) has **Duplicate database** and **Duplicate with its rows**; Ctrl+K has **Duplicate database** and **Duplicate database with its rows**.

- The copy goes right after the database, named like it with "copy" after, and opens. It has the database's text, properties, views and row templates, and the default template.
- With its rows, every row comes along with its text and values. A relation between rows of the database links the copies; one to another database links the same rows there, one way only, since the other database already shows the first.
- The notice has **Undo**, which moves the copy to the trash.

### Import and export CSV

To bring a spreadsheet in, save it as a CSV file, then choose **CSV file as a database…** under **Import** in the **▾** beside **New page** in the sidebar, or **Import CSV as a database** in Ctrl+K.

![Import CSV with each column's type](/shots/database-import.png)

- **Import CSV** shows the file's columns. The first column becomes the rows' titles. Each other column gets the type its values suggest: **Number**, **Checkbox** (yes, no, true, false, x), **Date** (2026-12-31, with a time or a range if you like), **Email**, **URL** (web addresses), **Select** when the same few words come back, **Multi-select** when they come with commas between, and **Text** otherwise. Change a type with its picker, or choose **Leave out** to skip a column. Name the database and press **Import**.
- The new database goes at the end of the sidebar's pages, in the project shown, and opens. The notice says how many rows it has, with **Undo**. A value that doesn't fit its column's type (words in a Number column) is left empty, and the notice says how many were.
- Comma, semicolon and tab separated files all work. Files saved by Excel on Windows (Windows-1252 or Unicode Text) read with their accents. Import reads about 4 MB of text and up to 10,000 rows after the header. The dialog says how many rows are left out. Option names keep their first 40 characters, text its first 2,000.
- To take a view out, choose **Export view as CSV** in **Database options** (**⋯**) or Ctrl+K, and pick where to save it. The file has the rows the view's filters keep, in its sort order, with the title and the columns it shows. Numbers are written plain, options and linked rows by name, dates as 2026-12-31, ticks as Yes or No, so a spreadsheet opens it, and **Import** reads text, numbers, options, dates and ticks back the same. Linked rows, people and worked-out values (formulas, rollups, IDs, times) come back as words.

## Databases inside a page

A database can also live inside a page, between its paragraphs, like a table in a document. It shows the same views, filters, sorts and layouts as a database page, and changes made in it, in the database's own page or by an agent show in both at once.

![A Weekly review page with a Reading list database inside it](/shots/database-block.png)

- Type **/database** in a page to make a new database there. It is a subpage of that page (it shows in the sidebar under it), ready for its name: type it in the block's head. **New row**, **+** and the view tabs work as in a database page.
- Type **/linked view** to show a database that lives elsewhere, then pick it from **Choose a database**. The block gets a view of its own, named after the page, so its filters, sorts and layout don't change the database's other views. Its head says **Linked view**.
- Click a view's tab in the block to show another view there; the page keeps the choice.
- **Open as page** (the link button in the block's head) opens the database itself.
- The **⋯** menu in the head has **Turn into page**, for a database made in this page: the block becomes a link to the database's page, which stays a subpage. **Remove block** takes the block out of the page and leaves the database where it is; Ctrl+Z puts the block back.
- Deleting the block never deletes the database. To delete it, open it and move it to the trash. If its database is in the trash, the block says so, with **Restore**; if it is an ordinary page now, with **Turn into a database**.
- From the keyboard: click the block (or move onto it with the arrow keys) and press **Enter** to step into its rows; **Escape** in the rows goes back to the page with the block selected. Ctrl+K's table, card and view commands act on the block's rows while your keyboard is in them.

## Start rows from templates

A row template fills in a new row's properties and text, such as a Bug template with its Severity and a list of steps to write. A database can have several, and one can be the default.

![The New menu of a Bugs database, with two templates and the default one starred](/shots/database-templates.png)

- **New** at the right end of the database's toolbar adds a row from the default template, or an empty row when there is none. **New row**, a board group's **+** and a calendar day's **+** use the default template too.
- The **▾** beside New lists **Empty row** and every template: click one to start a row from it. It copies the template's title, icon, text and values; times, authors and the ID are the new row's own. Ctrl+K has **New row from a template**, which opens this list.
- **New template** at the end of the list (or **New row template** in Ctrl+K) makes an empty template and opens it. Write it like any row page: its title, its text and its properties under the title.
- The star after a template makes it the default; press it again to go back to empty rows. The **⋯** after it has **Edit template**, **Use as default**, **Duplicate template** and **Delete template**, which moves it to the trash with **Undo**.
- Templates are not rows: views, totals, relations and agents leave them out, and the sidebar doesn't count them. A row page whose **Template** button you press becomes a template of its database; press it again to make it a row.

## The table

The table has the rows' titles first, then a column per property, in the properties' order. It runs the full width of the page and scrolls sideways when the columns don't fit. A database with thousands of rows scrolls as smoothly as one with ten.

- Click a cell to change its value, with the same controls as on a row page: a field for text, numbers, links, emails and phones, the list of options for a select, multi-select or status, the date editor for a date, and a tick for a checkbox. Created time, Edited time, Created by, Edited by and ID are filled in by Ariadne and can't be changed.
- **New row** under the table (or **New row** in Ctrl+K) adds a row at the end, from the default template if there is one, with its title ready to type. Press Enter to keep the title, or Escape to leave it.
- The **+** at the end of the header row adds a property, as **Add a property** does on a row page.
- Click a column's heading to sort the view by it (**Sort ascending**, **Sort descending**, and **Remove sort** once it is sorted; an arrow marks the sorted column), rename the property, change its type, duplicate it, move the column left or right, hide it in this view, or delete the property. See [Change a property](#change-a-property).
- Drag a column's right edge to make it wider or narrower; double-click the edge to give it back its usual width. Drag a column by its heading to put it somewhere else.
- **Delete row** in Ctrl+K moves the row your keyboard is on to the trash, with **Undo**.
- Changes made in another window, by the assistant or by an agent show at once, without moving what you are typing in.

### Open a row

- Click a row's title, or press Enter on it, to open the row as a page.
- Press Space on a row to open it **beside the table**: its title and properties show in a panel on the right, where you can change them. J and K, or Up and Down, move to the next or previous row and the panel follows. **Open as page** (Ctrl+Enter) opens it as a page to write in it, and Escape or the close button closes the panel.

### Change many rows at once

Pick rows, then change them all from the bar under the table.

![Two rows of a database selected, with the bar under the table](/shots/database-selected.png)

- Point at a row and click the box at its start, or Ctrl-click (Cmd-click on a Mac) anywhere in the row. Shift-click picks every row from the last one you picked. The box in the header picks every row shown, or none.
- From the keyboard: Shift+Space or X picks the row you are on, Shift+Up and Shift+Down pick rows on from it, and Ctrl+A picks every row the view shows. Escape clears the selection.
- The bar says how many rows are picked. **Set property** lists the properties: pick one and change it as you would in a cell, and every picked row gets that value. A checkbox is ticked on all of them, or unticked when all were ticked. A select, status or date shows the value the rows share, if they share one.
- **Duplicate** copies each picked row right after itself, with its icon, text and values; an ID gets a new number.
- **Delete** asks for a second press, then moves the rows to the trash.
- Each change shows **Undo** in the notice and on the bar, and Ctrl+Z in the table takes it back too. Undoing a value leaves any row someone changed since as it is.
- Ctrl+K has **Select row**, **Select every row**, **Clear the row selection**, **Set a property on selected rows**, **Duplicate selected rows**, **Delete selected rows** and **Undo the last change to selected rows**.

A row hidden by a filter or a search leaves the selection. Ctrl+A picks up to 5,000 rows at once.

### Totals under each column

Under each column, the footer can show a calculation over all rows: point at the footer and press **Calculate**, or choose **Calculate column** in Ctrl+K, then pick one. Every column can count all rows, empty and not empty values, their percentages and unique values. A number column can also show its sum, average, median, smallest and largest value and range; a date its earliest and latest day and the days between; a checkbox how many are ticked or not. Pick **None** to hide it again. Each view keeps its own choices.

### From the keyboard

Press Tab to reach the table; one cell has the keyboard at a time.

- The arrow keys move between cells, Home and End go to the first and last column, and Ctrl+Home and Ctrl+End to the first and last row. J and K move down and up a row.
- Enter edits the cell, or opens the row from its title. F2 edits the cell, or renames the row from its title.
- Space opens the row beside the table, or ticks a checkbox.
- Delete takes the value off, and **Undo** in the notice puts it back.
- Shift+F10 opens the column's menu.
- Shift+Space or X picks the row, Shift+Up and Shift+Down pick rows on from it, Ctrl+A picks every row, and Ctrl+Z undoes the last change to picked rows. See [Change many rows at once](#change-many-rows-at-once).
- Escape clears the selection, then closes the row beside the table, then leaves the table for the page.

Ctrl+K has a command for each of these while your keyboard is in the table: **Open row as page**, **Open row beside the table**, **Edit cell**, **Clear cell**, **Next row**, **Previous row**, **Calculate column**, **Delete row**, and **Close the row beside the table**. All keys are listed under [Database tables](/reference/shortcuts#database-tables) too.

## Views

Above the table, each **view** of the database is a tab: the same rows, filtered, sorted and shown its own way. A database starts with one view, **Table**, and every change you make to filters, sorts, columns and widths is kept in the view you are in, at once, for every window. Ariadne opens a database on the view you last looked at.

- **+** after the tabs adds a view and lets you name it straight away. Click a tab to switch to it.
- **…** after the tabs (or a right-click on a tab, or Shift+F10 on it) opens the view's menu: **Rename**, **Duplicate**, **Move left**, **Move right** and **Delete**. Deleting a view shows **Undo** in the notice; a database always keeps at least one view.
- From the keyboard: Tab to the tabs, Left and Right move between them, F2 renames the view, and Ctrl+Shift+Page Up or Page Down moves it left or right.
- Ctrl+K has **New view**, **Rename view**, **Duplicate view**, **Move view left**, **Move view right** and **Delete view** for the view shown.

### Filter

**Filter** (or F in the table, or **Filter rows** in Ctrl+K) opens the filters of the view. **Add filter** adds a condition: pick a property (or the title), how to compare, such as **is**, **contains**, **is less than**, **is before** or **is empty**, and a value. Values you type apply as you type. Dates can be compared with today, a week ago, next month and so on, or with an exact day.

- Several filters are joined with **And** (every condition holds) or **Or** (any one holds): pick it on the second line.
- **Add filter group** adds conditions joined their own way, such as _Stage is To try_ **and** (_Minutes is less than 30_ **or** _Tried_).
- The filters in use show as chips under the toolbar; the **×** on a chip removes it and **Clear** removes them all.
- A row you change so that it no longer matches stays in sight until you change the filters, sorts or search, so it doesn't vanish under you.

### Sort

**Sort** (or **Sort rows** in Ctrl+K) orders the rows. **Add sort** sorts on a property, **Ascending** or **Descending**; with several sorts the first decides first and the next ones break ties. Move a sort up or down with its arrows, or Alt+Up and Alt+Down. Without a sort, rows keep the database's order.

### Display

**Display** (or **Display options** in Ctrl+K) sets how the view shows its rows:

- **Layout** is **Table**, **Board**, **List**, **Gallery**, **Calendar** or **Timeline**. See [Board, list and gallery](#board-list-and-gallery) and [Calendar and timeline](#calendar-and-timeline).
- **Calendar by** or **Timeline by** (calendar and timeline) is the date that places each row: a Date property, or Created time or Edited time. A calendar or timeline starts with the database's first Date property.
- **Grouping** (board and list) puts the rows in a group per option of a select, multi-select or status, ticked and not ticked for a checkbox, or per day, week, month or year of a date (**Dates by**), or per person for Created by and Edited by. A formula or rollup that gives a checkbox or a date groups like one. A board can split its columns again with **Sub-grouping**. **Hide empty groups** leaves out groups with no rows.
- **Card size** (board and gallery) is **Small**, **Medium** or **Large**, and **Card cover** (gallery) shows each row's **First image** on top of its card, or **None**.
- **Ordering** is the first sort, picked here in one go.
- **Wrap long text** shows long values on several lines instead of cutting them off. It is in Ctrl+K as **Wrap long text** too.
- **Properties shown** ticks the columns this view shows; **Show all** and **Hide all** do them at once. A hidden column stays in the database and on every row page.

### Board, list and gallery

Pick **Board**, **List** or **Gallery** under **Layout** in **Display** to see the rows as cards instead of a table. Each view keeps its own layout, so a database can have a table, a board by status and a gallery side by side as tabs.

![A Recipes database as a board, a column per stage](/shots/database-board.png)

- A **board** has a column per group, side by side; it starts grouped by the first status or select. With **Sub-grouping**, each group of the second property gets its own row of the same columns.
- A **list** has a row per row, its title first and its values after it, under a heading per group when it is grouped.
- A **gallery** shows cards in a grid, as many across as fit, each with the row's first image on top.
- A card shows the row's icon and title, then the properties the view shows that hold a value. Pick which in **Properties shown**.
- Click a card, or press Enter on it, to open the row as a page. Space opens it beside the view, as in the table.
- **Drag a card** to another column (or list group) to change its property: dropped in **Done**, its status becomes Done; in a multi-select group, it swaps that option for the new one; in a date group, the date moves to the group's first day. The notice says where it went, with **Undo**. From the keyboard, press Alt+Left or Alt+Right on a board card (Alt+Up or Alt+Down moves it to the next row of a sub-grouped board, or the next group of a list).
- Each card's **…** (or Shift+F10) has **Open as page**, **Open beside the view**, **Move to** each other group, and **Delete**, with **Undo**.
- A group's heading folds it (Enter or a click) and shows how many rows it holds; its **+** adds a row already in that group. Drag a heading to move the group, or press Alt with an arrow key on it. Folds and the groups' order are kept in the view.
- Arrow keys, and J and K, move from card to card. Delete moves the card's row to the trash, with **Undo**, and Escape leaves the cards.
- Ctrl+K has **Open card as page**, **Open card beside the view**, **Move card to group…**, **Move card to the next group**, **Move card to the previous group**, **Delete card**, **Fold or unfold group**, **Move group earlier**, **Move group later** and **New row in this group**. All keys are listed under [Database boards, lists and galleries](/reference/shortcuts#database-boards-lists-and-galleries).

Cards can't be moved between groups of Created time, Edited time, Created by or Edited by, which Ariadne fills in.

### Calendar and timeline

Pick **Calendar** or **Timeline** under **Layout** in **Display** to see the rows by a date. Each view keeps its own layout and date, so a database can have a calendar of when recipes are served beside its table.

![A Recipes database as a calendar, with the rows without a date beside it](/shots/database-calendar.png)

- A **calendar** shows a month or a week, Monday first, with each row on its day. A row with a date range shows on every day it covers. A day of a month shows a few rows and **+N more**, which opens that week. **Month** and **Week** at the top switch between them, and the view keeps your choice.
- A **timeline** shows a row per dated row, its title on the left and a bar from its first day to its last. **Days**, **Weeks** and **Months** at the top zoom in and out, and the view keeps the zoom. The red line is today.
- **Previous**, **Today** and **Next** turn the calendar or timeline.
- Rows without a date are listed under **No date** on the right. Drag one onto a day, or onto the timeline where you want it to start, or give it a day with its date field.
- **Drag a row** to another day to move it; a range keeps its length. On the timeline, drag a bar to move it, or drag either end of a bar to change when it starts or ends. Drop a row on **No date** to take its date off. The notice says what changed, with **Undo**.
- From the keyboard, Alt+Left and Alt+Right move a row a day earlier or later, and Alt+Up and Alt+Down a week. On the timeline, Alt+Shift+Left and Alt+Shift+Right move the row's end; its start moves from Ctrl+K (**Start row a day earlier**, **Start row a day later**). The arrow keys alone move between rows.
- Click a row, or press Enter on it, to open it as a page. Space opens it beside the view. Shift+F10 opens its menu: **Open as page**, **Open beside the view**, **Remove the date** and **Delete**. Delete moves it to the trash, with **Undo**, and Escape leaves the calendar or timeline.
- The **+** on a day of the calendar adds a row on that day.
- Ctrl+K has **Show earlier dates**, **Show later dates**, **Show today on the calendar or timeline**, **Move row a day later** and **earlier**, **Move row a week later** and **earlier**, **End row a day later** and **earlier**, **Start row a day earlier** and **later**, **Remove the row’s date**, **New row on this day**, **Open the row as page**, **Open the row beside the view** and **Open the row’s menu**. All keys are listed under [Database calendars and timelines](/reference/shortcuts#database-calendars-and-timelines).

Rows placed by Created time or Edited time can't be moved, since Ariadne fills those in.

### Search

**Search** at the end of the toolbar narrows the rows to those whose title or values contain the words, as you type. It belongs to the window rather than the view, and empties when you leave the database. **Search in database** in Ctrl+K puts the cursor there.

### Columns from the keyboard

With your keyboard on a cell, Ctrl+K has **Hide column**, **Move column left**, **Move column right**, **Make column wider** and **Make column narrower**.

## Properties

Each row of a database has the database's **properties**, shown as the table's columns and under the row's title when you open it, such as a recipe's Stage, Minutes and Tags. Every row has the same properties, each with its own value.

![An order row with its properties under the title, a formula's total among them](/shots/row-properties.png)

- **Add a property** at the end of the list asks for a name and a type: **Text**, **Number**, **Select** (one option), **Multi-select** (several), **Status** (Not started, In progress, Done), **Date** (a day or a range, with a time if you like), **Checkbox**, **URL**, **Email**, **Phone**, **Relation** or **Person** (see [Link rows](#link-rows-tasks-and-pages)). Ariadne fills in seven more types itself: **Rollup** (see [Sum up linked rows](#sum-up-linked-rows)), **Formula** (see [Work values out with formulas](#work-values-out-with-formulas)), **Created time**, **Edited time**, **Created by**, **Edited by** (you, the assistant or an agent) and **ID** (a number per row, in row order).
- On a row page, click a value to change it. From the keyboard, Tab from the title to the properties, move with Up and Down, and press Enter to edit. Typing on a text or number value starts editing it; Enter saves and Escape leaves it as it was. Delete takes a value off, and **Undo** in the notice puts it back. Escape leaves the properties for the page.
- A select, multi-select or status opens a list of its options: type to find one, or type a new name and choose **Create** to add it. A multi-select stays open so you can pick several.
- A date opens a small editor with the start day, **End date** for a range, **Include time** and **Clear**. Days can be typed in words, as in the date picker (`fri`, `14 dec`).
- Numbers can be written as `1,234.5`, `1.234,5` or `50%`. A URL without `https://` gets it, and **Open** next to it opens it in a tab.
- Properties without a value fold away behind **Show empty properties**, so a row shows only what it has.
- Changes show at once in every window, and Ariadne says so when a value can't be kept, such as a number that isn't one.

### Change a property

Click a property's name (a column's heading in the table), or press Shift+F10 on its value, to open its menu. Every change applies to all rows of the database, and **Undo** in the notice takes it back.

![A formula property's menu with its name, type, format, formula and actions](/shots/property-menu.png)

- **Rename**: type the new name at the top and press Enter.
- **Type** changes what the property holds. Values are carried over where they fit: text becomes options (a multi-select splits it at commas) and options become text, numbers become text and text that reads as a number becomes one, and a select's option is kept by a multi-select. When some values can't be kept, Ariadne says how many first and asks before it goes on; **Undo** brings them back. Created time, Edited time, Created by and Edited by keep their type, and so do a relation, a person, a rollup and a formula: nothing else turns into one, so add a new property instead.
- **Format** (for a number) picks plain, with commas, percent, a currency or a progress bar.
- **Duplicate** adds a copy with every row's value right after it.
- **Move up** and **Move down** (**Move left** and **Move right** in the table), or Alt+Up and Alt+Down on a row page's value, change the order. You can also drag a property by its name on a row page.
- **Delete** asks for a second press, then takes the property off every row; **Undo** puts it back with its values.

A database can have up to 100 properties; Ariadne says so when you try to add one more. The same changes are in Ctrl+K as **Rename property**, **Change property type**, **Duplicate property**, **Move property up**, **Move property down** and **Delete property**, for the property your keyboard is on.

### Link rows, tasks and pages

A **Relation** links each row to rows of a database, to tasks, or to any page, such as a book's authors or the tasks a release needs. When you add one, **Links to** picks which: this database, another database, a project's tasks (under **Tasks of a project**), **Any task** or **Any page**.

![A book row linked to its authors, with the relation's menu open](/shots/database-relation.png)

- For a database or a project's tasks, tick **Show on the other side too** to make the relation two-way: the other database, or that project's tasks, gets a property named after this one that shows each link back, and changing either side changes both. A release linked to its tasks shows on each task, and linking a release from the open task shows the task on the release.
- Click a relation's value to open its menu. Type to find a row, task or page, and press Enter (or click) to link or unlink it; the menu stays open so you can link several. Ctrl+Enter opens the one your keyboard is on.
- Each link shows as a chip with its title. Click a chip to open that row or page, or the task in Tasks.
- A linked row, task or page that goes to the trash drops out of the chips, and comes back with its link when you restore it. Deleting a linked row leaves the other links as they are.
- Deleting one side of a two-way relation leaves the other side linking one way; **Undo** joins them again. **Duplicate** makes a one-way copy.
- The property's menu says what a relation **Links to**.

A **Person** names people a row is about: **You**, your [identities](/settings/ai#identities), and people from your mail and calendars. Click the value, type a name or an address, and press Enter to add or remove someone. An address nobody has yet can be added as typed.

In a view's **Filter**, a relation or person **contains** or **does not contain** someone or something, or **is empty**. **Sort** orders people by name and a relation by how many it links.

### Sum up linked rows

A **Rollup** shows what the rows a relation links hold, summed up: a project's total cost from its items, how many of its tasks there are, or the share of its items that are done. When you add one, pick:

- **Relation**: which of the database's relations it reads through. A database needs a relation first.
- **Property**: what it reads on the linked rows, their **Title** or one of their properties (not a relation, another rollup, a formula, Edited time or Edited by). Over a project's tasks it reads any of their properties too; over **Any task** or **Any page** it reads their title.
- **Calculate**: **Show values** (the values in words, joined by commas), **Count all** (the linked rows), **Count values** (linked rows with a value, or ticked for a checkbox), and for numbers **Sum**, **Average**, **Min**, **Max** and **Range**, for dates **Min** and **Max** (the earliest and latest day) and **Range** (the days between), and for a checkbox **Percent checked**.

![A project's rollup summing its items' costs, with its menu open](/shots/database-rollup.png)

A rollup reads like what it comes to: a sum of prices shows in euros, a percent with %, the earliest date as a date. It changes at once when a linked row changes, is renamed, goes to the trash or comes back, in every window. You can't type in a rollup; to change what it reads, open its menu and pick another **Relation**, **Property** or **Calculate**, and **Undo** in the notice puts it back. A rollup whose relation or property was deleted stays empty until you pick another.

**Filter**, **Sort** and the totals under a column treat a rollup like the number, date or words it shows: a total cost can be **greater than** 500, the earliest date **before** today.

### Work values out with formulas

A **Formula** works each row's value out from the row's other properties: a price times a quantity, how many days are left until a due date, or a word that says whether a row is late. When you add one, type the formula under **Formula**. It reads a property with `prop("Name")`, such as `prop("Price") * prop("Quantity")`.

![A Formula property's menu: its formula, what it gives and its format](/shots/database-formula.png)

- As you type, Ariadne offers the functions and properties that match: Up and Down pick one, and Tab or Enter puts it in. **Ctrl+Space** lists everything you can use.
- The line under the formula says what it gives (a number, text, a checkbox or a date), or in plain words what is wrong, such as _This database has no property “Prise”. Did you mean Price?_ A formula with a mistake isn't saved.
- **Operators**: `+ - * / %` and `^` for a power, `+` also joins text; `== != < <= > >=` compare; `and`, `or` and `not` join tests; `test ? this : that` picks one of two.
- **Functions**: `if`, `and`, `or`, `not` and `empty` for logic; `round`, `floor`, `ceil`, `abs`, `sqrt`, `pow`, `mod`, `min`, `max`, `sum` and `toNumber` for numbers; `length`, `concat`, `format`, `lower`, `upper`, `trim`, `contains`, `startsWith`, `endsWith`, `replace` and `slice` for text; `now`, `today`, `dateAdd`, `dateSubtract`, `dateBetween`, `dateRange`, `start`, `end`, `parseDate`, `year`, `month`, `day`, `weekday`, `hour` and `minute` for dates. Date units are `"years"`, `"months"`, `"weeks"`, `"days"`, `"hours"` and `"minutes"`.
- A formula can read the title (`prop("Title")`), text, numbers, options (by name), checkboxes, dates, the created and edited times and authors, rollups and other formulas. To use a relation, add a rollup over it and read the rollup.
- An empty value stays empty: a price times an empty quantity shows nothing, and so does a division by zero.

A formula reads like what it gives and changes at once when the row changes, in every window. **Filter**, **Sort**, **Grouping** and the totals under a column treat it like that number, text, checkbox or date. To change the formula, open its menu and edit it there: Enter or closing the menu saves it, Esc leaves it as it was, and **Undo** in the notice puts the old one back. The keys are under [Formula field](/reference/shortcuts#formula-field). A formula that gives a number has a **Format** too, such as Euro or Percent. Renaming a property keeps the formulas that read it working; a formula that reads a deleted property stays empty, and its menu says why, until the property comes back or you change the formula.

[Search](/use/search) finds a row by its properties' words too: its options, text, web addresses, emails, phone numbers and people.

Agents and the [assistant](/use/assistant) work with databases too: they list a database's views and read its rows through one, save a new view with its filters, sorts and layout (a calendar or timeline by a date too), add rows, start rows from a template, make templates and choose the default, duplicate a database, import a CSV as a new database and read one out as CSV, change many rows at once, link rows by title, and add, change or delete properties, relations, rollups and formulas included (a project's id adds one to its tasks). A row reads to them as Markdown that starts with its properties, one `Name: value` line each between `---` lines, and they can change a row by sending those lines back. A database inside a page reads to them as a link line, `[Reading list](ariadne:database?id=…&view=…)`, and they can show a database in a page by writing that line. See [Connect agents over MCP](/reference/mcp) for the tools.
