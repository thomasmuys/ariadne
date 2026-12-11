# Databases

A database is a page whose subpages are its rows, such as a Recipes page with a page per recipe. Its rows show as a table under its title, a column per property. Each row is still an ordinary page you can open, write in, link to and search.

![A Recipes database as a table, with a total under Minutes](/shots/database.png)

## Make a database

- Press **Database** in the header of a page, or choose **Turn into database** in Ctrl+K. Its subpages become its rows. The notice says how many rows it has, with **Undo**.
- In the sidebar a database is one entry with its number of rows; its rows are not listed there, so a database of thousands of rows keeps the tree short. Drag a page onto it to make the page a row.
- Press **Database** again, or choose **Turn into page**, to make it an ordinary page: its rows show as subpages again, with **Undo**. Turn it back into a database within 30 days and anything it held comes back.
- Moving, trashing and restoring a database takes its rows along, like any page with subpages.

## The table

The table has the rows' titles first, then a column per property, in the properties' order. It runs the full width of the page and scrolls sideways when the columns don't fit. A database with thousands of rows scrolls as smoothly as one with ten.

- Click a cell to change its value, with the same controls as on a row page: a field for text, numbers, links, emails and phones, the list of options for a select, multi-select or status, the date editor for a date, and a tick for a checkbox. Created time, Edited time, Created by, Edited by and ID are filled in by Ariadne and can't be changed.
- **New row** under the table (or **New row** in Ctrl+K) adds a row at the end, with its title ready to type. Press Enter to keep the title, or Escape to leave it.
- The **+** at the end of the header row adds a property, as **Add a property** does on a row page.
- Click a column's heading to rename the property, change its type, duplicate it, move it left or right, or delete it. See [Change a property](#change-a-property).
- **Delete row** in Ctrl+K moves the row your keyboard is on to the trash, with **Undo**.
- Changes made in another window, by the assistant or by an agent show at once, without moving what you are typing in.

### Open a row

- Click a row's title, or press Enter on it, to open the row as a page.
- Press Space on a row to open it **beside the table**: its title and properties show in a panel on the right, where you can change them. J and K, or Up and Down, move to the next or previous row and the panel follows. **Open as page** (Ctrl+Enter) opens it as a page to write in it, and Escape or the close button closes the panel.

### Totals under each column

Under each column, the footer can show a calculation over all rows: point at the footer and press **Calculate**, or choose **Calculate column** in Ctrl+K, then pick one. Every column can count all rows, empty and not empty values, their percentages and unique values. A number column can also show its sum, average, median, smallest and largest value and range; a date its earliest and latest day and the days between; a checkbox how many are ticked or not. Pick **None** to hide it again. Each database keeps its own choices.

### From the keyboard

Press Tab to reach the table; one cell has the keyboard at a time.

- The arrow keys move between cells, Home and End go to the first and last column, and Ctrl+Home and Ctrl+End to the first and last row. J and K move down and up a row.
- Enter edits the cell, or opens the row from its title. F2 edits the cell, or renames the row from its title.
- Space opens the row beside the table, or ticks a checkbox.
- Delete takes the value off, and **Undo** in the notice puts it back.
- Shift+F10 opens the column's menu.
- Escape closes the row beside the table, then leaves the table for the page.

Ctrl+K has a command for each of these while your keyboard is in the table: **Open row as page**, **Open row beside the table**, **Edit cell**, **Clear cell**, **Next row**, **Previous row**, **Calculate column**, **Delete row**, and **Close the row beside the table**. All keys are listed under [Database tables](/reference/shortcuts#database-tables) too.

## Properties

Each row of a database has the database's **properties**, shown as the table's columns and under the row's title when you open it, such as a recipe's Stage, Minutes and Tags. Every row has the same properties, each with its own value.

![A recipe row with its properties under the title](/shots/row-properties.png)

- **Add a property** at the end of the list asks for a name and a type: **Text**, **Number**, **Select** (one option), **Multi-select** (several), **Status** (Not started, In progress, Done), **Date** (a day or a range, with a time if you like), **Checkbox**, **URL**, **Email** or **Phone**. Ariadne fills in five more types itself: **Created time**, **Edited time**, **Created by**, **Edited by** (you, the assistant or an agent) and **ID** (a number per row, in row order).
- On a row page, click a value to change it. From the keyboard, Tab from the title to the properties, move with Up and Down, and press Enter to edit. Typing on a text or number value starts editing it; Enter saves and Escape leaves it as it was. Delete takes a value off, and **Undo** in the notice puts it back. Escape leaves the properties for the page.
- A select, multi-select or status opens a list of its options: type to find one, or type a new name and choose **Create** to add it. A multi-select stays open so you can pick several.
- A date opens a small editor with the start day, **End date** for a range, **Include time** and **Clear**. Days can be typed in words, as in the date picker (`fri`, `14 dec`).
- Numbers can be written as `1,234.5`, `1.234,5` or `50%`. A URL without `https://` gets it, and **Open** next to it opens it in a tab.
- Properties without a value fold away behind **Show empty properties**, so a row shows only what it has.
- Changes show at once in every window, and Ariadne says so when a value can't be kept, such as a number that isn't one.

### Change a property

Click a property's name (a column's heading in the table), or press Shift+F10 on its value, to open its menu. Every change applies to all rows of the database, and **Undo** in the notice takes it back.

![A property's menu with its name, type and actions](/shots/property-menu.png)

- **Rename**: type the new name at the top and press Enter.
- **Type** changes what the property holds. Values are carried over where they fit: text becomes options (a multi-select splits it at commas) and options become text, numbers become text and text that reads as a number becomes one, and a select's option is kept by a multi-select. When some values can't be kept, Ariadne says how many first and asks before it goes on; **Undo** brings them back. Created time, Edited time, Created by and Edited by keep their type.
- **Format** (for a number) picks plain, with commas, percent, a currency or a progress bar.
- **Duplicate** adds a copy with every row's value right after it.
- **Move up** and **Move down** (**Move left** and **Move right** in the table), or Alt+Up and Alt+Down on a row page's value, change the order. You can also drag a property by its name on a row page.
- **Delete** asks for a second press, then takes the property off every row; **Undo** puts it back with its values.

A database can have up to 100 properties; Ariadne says so when you try to add one more. The same changes are in Ctrl+K as **Rename property**, **Change property type**, **Duplicate property**, **Move property up**, **Move property down** and **Delete property**, for the property your keyboard is on.

[Search](/use/search) finds a row by its properties' words too: its options, text, web addresses, emails and phone numbers.

Agents and the [assistant](/use/assistant) work with databases too: they list a database's rows, add rows, change many rows at once and add, change or delete properties. A row reads to them as Markdown that starts with its properties, one `Name: value` line each between `---` lines, and they can change a row by sending those lines back. See [Connect agents over MCP](/reference/mcp) for the tools.

Filters, sorts and saved views, and board, gallery and calendar views of a database are on their way.
