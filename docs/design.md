# Design system

How Ariadne looks and feels, and the rules every view follows. Read this before changing anything a user sees. [design/VISUAL-BASELINE.md](design/VISUAL-BASELINE.md) still holds the routes, required states and the keyboard and focus contract. Where the two differ on looks (colours, type, spacing, components), this file wins. Accessibility and focus rules from the baseline still apply in full.

## Status

The tokens exist and every sheet uses them where a value matched. The layout and component rules below are the **target**: views adopt them in their own pull requests, tracked as issues labelled `design`. Until a view is moved over, it may still differ. Known gaps today:

- The search palette, embed prompt and subtasks dialog have their own surfaces (issue #439).
- Rows that act as links (history entries, favourites, home items, run links, a task's parent, labels and subtask links, board lanes) keep their own flat style. The label picker and the table's column menu list checkboxes and colour pickers, so their rows aren't `menu-item`s.
- Runs and chat keep their two panes side by side at 760 px, so each pane is narrow there.

Don't restyle another view as a side effect: move a view to the target only in a pull request meant for it, and update this list when you do.

## Principles

- **Calm and readable first.** Writing is the main job, so the page is quiet: one serif reading column, few borders, and controls that stay out of the way until you need them.
- **One way to do each thing.** A button, field, menu or panel looks and behaves the same in every view. Before inventing a style, reuse the pattern below.
- **Hierarchy through type and space, not boxes.** Use size, weight and whitespace to group things. Add a border only where a boundary matters (fields, cards, panels).
- **Colour carries meaning, not decoration.** The accent marks the current place and the main action. Status always comes with text.
- **Both themes are first class.** Every change is checked in light and dark.

## Tokens

Every colour, size and shadow comes from a token in `apps/desktop/src/renderer/theme.css`. Never write a raw colour. For a size, use the token whenever one fits. `theme-contrast.test.ts` checks the contrast floors below on the tokens themselves.

### Colour roles

| Role            | Token                                                                                           | Use                                                                |
| --------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Canvas          | `--canvas`                                                                                      | Window background behind the sidebar and views                     |
| Surface         | `--surface`                                                                                     | Pages, panels, cards, fields                                       |
| Text            | `--text`                                                                                        | Body text and titles: at least 7:1 on canvas, surface and selected |
| Secondary text  | `--text-2`                                                                                      | Metadata, hints, labels: at least 4.5:1 on the same                |
| Accent          | `--accent`, `--on-accent`                                                                       | Links, focus ring, the current place, primary buttons              |
| Selected        | `--selected`                                                                                    | The selected nav row, list item or toggle                          |
| Border          | `--border`                                                                                      | Separators, cards, panels                                          |
| Hover           | `--hover`, `--hover-strong`                                                                     | Hover backgrounds over any surface                                 |
| Danger          | `--danger`, `--danger-bg`, `--danger-strong`                                                    | Destructive actions and errors                                     |
| Depth           | `--shadow`, `--shadow-soft`, `--backdrop`                                                       | Only through the elevation tokens and dialogs                      |
| Content colours | `--callout-*`, `--code-*`, `--label-*`, `--highlight*`, `--status-*`, `--priority-*`, `--epic*` | Inside documents, task fields and calendar events only             |

The light theme is warm (green-grey text on off-white). The dark theme is neutral grey with no tint, and the green appears only as the accent. Add a new colour as a role in both themes, never as a one-off.

### Type

| Token            | Size  | Use                                                |
| ---------------- | ----- | -------------------------------------------------- |
| `--text-xs`      | 11 px | Section labels (upper case), badges, key hints     |
| `--text-sm`      | 12 px | Metadata, hints, dense table cells                 |
| `--text-base`    | 14 px | Default interface text, buttons, fields, menus     |
| `--text-md`      | 16 px | Panel and dialog titles                            |
| `--text-lg`      | 20 px | Headings inside a view                             |
| `--text-xl`      | 24 px | View titles (Tasks, Projects, Runs, Chat, History) |
| `--text-display` | 32 px | A page's or task's title                           |
| `--writing-size` | 18 px | Page body text, at line height 1.7                 |

- `--font-ui` (Segoe UI, then the system sans) is for everything in the interface, including view titles.
- `--font-writing` (Georgia) is for document content only: a page's title and body, and a task's description.
- `--font-mono` is for code, keys like `T-12` and run output.
- Weights: 400 for text, 600 for titles, section labels and the selected nav row. Don't use other weights.
- A page's title is always larger than any heading inside the page: headings in a page are `--text-xl`, `--text-lg` and `--writing-size`.

Some 13 px sizes are left over from before the scale. Move them to `--text-sm` or `--text-base` when you touch them.

### Space, radius, elevation and size

- **Spacing:** `--space-1` to `--space-7` are 4, 8, 12, 16, 24, 32 and 48 px. Use 8 between related controls, 16 between groups, 24 to 32 between sections, and 48 for a view's top padding.
- **Radius:** `--radius-sm` (4 px) for chips inside text, key hints and small toggles. `--radius` (6 px) for buttons, fields and cards. `--radius-lg` (10 px) for menus, popovers, panels and dialogs. `--radius-full` for pills and status dots.
- **Elevation:** `--elevation-1` for a card being dragged or lifted, `--elevation-2` for menus and popovers, `--elevation-3` for dialogs and the search palette. Anything that sits in the page's flow is flat and uses a border.
- **Sizes:** controls are `--control-height` (30 px) high, or `--control-height-sm` (24 px) inside dense rows. The sidebar is `--sidebar-width` wide. Reading columns are `--measure` (68ch) wide, list views are `--view-wide` (960 px), and tasks are `--view-full` (1200 px).

## Layout

```
┌───────────── sidebar ────────────┐┌──────────────────── view ────────────────────┐
│ Ariadne              [New page ▾]││  View title                  [quiet actions] │
│ Search                    Ctrl K ││  filters / toolbar                           │
│ Ask AI                    Ctrl J ││                                              │
│ Today                     Ctrl D ││  content                                     │
│ Tasks                            ││                                              │
│ Projects                         ││                                              │
│ Claude Code                      ││                                              │
│ ─────────                        ││                                              │
│ Project  [All projects ▾]        ││                                              │
│ FAVOURITES                       ││                                              │
│ RECENT                           ││                                              │
│ PAGES (tree)                     ││                                              │
│ Trash                            ││                                              │
│ ─────────                        ││                                              │
│ ● Connected           [Settings] ││                                              │
└──────────────────────────────────┘└──────────────────────────────────────────────┘
```

- **Sidebar.** Navigation rows are flat. They have no border, show a hover background, and use `--selected` with 600 weight for the current place. Keyboard hints sit right-aligned in `--text-xs`. The project switcher scopes the lists below it. Settings (theme, the quick capture shortcut, tips, version and updates) live behind one **Settings** button in the footer, not in the sidebar itself. The host status is a dot with a short word ("Connected", "Starting", "Offline"). Version details go in Settings.
- **View header.** Every view starts the same way: the title on the left (`--text-xl`, 600, `--font-ui`) and the view's actions on the right as quiet buttons, on one row (`.view-head`, `.view-title`, `.view-actions`; `createViewHead` in `view-head.ts` builds it). Filters and layout switches go on the row below (`.view-toolbar`). A page's or task's title is `--text-display` in `--font-writing` and wraps instead of being cut short (`textarea.doc-title`), so it takes its own row under the header row, which holds the context on the left (`.view-meta`: back, key, project) and the actions on the right. A status like "Saved" is a dot and a word (`.save-status`), first in the actions with a fixed width, so nothing shifts.
- **Widths.** Every view is a `.view`: the reading column (`--measure` plus padding) for pages, a task, a project's home and Projects. `.view.wide` (`--view-wide`) is for runs, chat and history, whose list and pane fill the window's height in one bordered box. `.view.full` (`--view-full`) is the widest; tasks use it in every layout, so switching layouts never moves the header. Trash lives in the sidebar, not in a view.
- **Side panels** (AI, comments) open on the right with a border, a header row (title in `--text-md`, a close button named for what it closes) and their own scroll (`.side-panel`, `.panel-head`; `createPanelHead` in `view-head.ts` builds the header). Settings inside a panel, like the AI provider and model, have visible labels. Content inside a panel is padded `--space-3`.
- **Narrow windows.** Every view works at 760 px with no sideways scrollbar; only wide content that scrolls on its own (the board's columns, the task table, tables and code in a page, browser tabs) may. Below 900 px, side panels overlay the view and views keep `--space-4` side padding. The **Hide sidebar** button (« in the sidebar's header) and Ctrl+\ shrink the sidebar to a `--sidebar-rail` with only that button and the status dot; the window remembers the choice (`sidebar-toggle.ts`). Board columns keep `--board-column-min` and the board scrolls sideways when they don't fit. Rows wrap instead of truncating titles, and titles break between words.

## Components

| Component            | Rules                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Button**           | Secondary by default: surface, border, `--radius`, `--control-height`, `--text-base`. **Primary**: accent fill with `--on-accent` text, at most one per view or dialog, for the action that moves forward (Create project, Send, Save key). **Quiet**: no border until hover; use it for toolbar and row actions. **Danger**: danger text, filled danger only in the confirm step. Actions have text labels. Only a few universally known icons may stand alone (close ×, star, the ▾ that opens a menu, « and » to hide and show the sidebar), and each has an `aria-label` and a tooltip with the same words. A disabled button stays visible at 50 % opacity.                                                                                                                                                             |
| **Field**            | `--control-height`, `--radius`, surface background, a border, padding 0 `--space-2`, and the accent focus ring. A field always has a visible label or a placeholder that says what to type, plus an accessible name. In dense rows (task list, table) fields are quiet: no border until hover or focus.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Select**           | Same box as a field. Prefer a menu button where the options need description or icons.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **Menu and popover** | `--surface`, border, `--radius-lg`, `--elevation-2`, 4 px inner padding. Items are 28 px high with `--radius-sm`, `--hover` on hover, and `--selected` for the active one. Esc closes the menu and focus returns to the opener.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Dialog**           | Centred, `--radius-lg`, `--elevation-3`, `--backdrop` behind, title in `--text-md`. Actions sit bottom right, with the primary action last (`.dialog-backdrop`, `.dialog`, `.dialog-title`, `.dialog-actions`). A popover holding a field (the embed prompt) is a `.menu`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Link**             | Accent colour and underlined, in documents and in the interface. A link that looks like a button is a button.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Section label**    | `--text-xs`, 600, upper case, letter spacing 0.04em, `--text-2`. Use it to name groups in the sidebar, a task's sections and filters.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Chip and badge**   | `--text-xs` or `--text-sm`, `--radius-full` for labels and status, `--radius-sm` for keys like `T-12`. A chip always has text, never colour alone.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Empty state**      | One sentence on what goes here, plus the action that adds the first item (`createEmptyState`, `.empty-state`; `compact` in the sidebar and side lists). When a field that adds items sits right above, that field is the action: the sentence points at it and it takes focus. It replaces the list, headings and bulk actions, and goes as soon as there is an item. Never an empty list with only headings.                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Status**           | Dot plus word (Saved, Saving…, Offline). Colour never stands alone.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Tabs**             | A `role="tablist"` row on `--canvas`. Each tab is a title button in `--text-sm` with a close × after it; the active one sits on `--surface` with a border and 600 weight. Left and Right move between tabs, a middle click closes one, and New tab follows the row as a quiet button. The Browser view has no view header or width frame: its tab row and address bar are its header, and pages use the full width. Its **Clip** panel is a side panel beside the page area that narrows it, never over it, since pages are drawn above the window. The task view's **saved views** use the same tabs between its header and toolbar, without a close ×: the shown view's actions (Save changes, Revert, Rename, Delete, Save view) follow the row as quiet buttons, and unsaved changes show as an Edited badge in the tab. |

## Using this in a pull request

- Buttons: the plain `button` is secondary. Add `primary`, `quiet`, `danger` or `icon` as a class, and `small` for the compact size in headers and rows. Menus: add `menu` to the container and `menu-item` to each item. Fields get their border from the base rule (`--field-border`); a standalone field, select or text area gets the `field` class for the shared box (a text area pads its lines instead of taking the control height), and `field small` in a header or dense row. Don't restate the box in a view's sheet; keep only what differs there (width, layout, `resize`). A board card hides its empty fields until hover or focus, like a list row.
- Use tokens. A raw `px` font size, radius or shadow needs a reason in the PR.
- Reuse the patterns above. If a view needs something new, add it here in the same PR.
- Check light and dark, at 1280 and 760 px wide, with the quality-review tour, and attach before and after screenshots for visible changes.
- Styles live in one sheet per feature in `apps/desktop/src/renderer/styles/` (see [engineering.md](engineering.md)). Shared component rules go in `base.css`.
