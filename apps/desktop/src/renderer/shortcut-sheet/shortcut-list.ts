import { TABLE_ACTIONS } from '@ariadne/editor';
import type { CaptureShortcutState } from '../../capture-shortcut.ts';
import { keyName, type Command } from '../commands/registry.ts';
import { replaceKey } from '../page-find/find-keys.ts';

/** One line of the sheet: what to press, and what it does. */
export interface ShortcutEntry {
  /**
   * The keys, as ProseMirror names them (`Mod-Alt-ArrowUp`, where Mod is Ctrl
   * or Cmd on macOS); more than one means any of them. With `typed`, text to
   * type instead (`[[`).
   */
  keys: readonly string[];
  typed?: boolean;
  what: string;
  /** Set for a shortcut the user can change, and where. */
  change?: 'capture';
}

export interface ShortcutGroup {
  title: string;
  entries: readonly ShortcutEntry[];
}

export interface ShortcutListOptions {
  /** The window's commands; those with a key are listed under Anywhere. */
  commands: readonly Command[];
  mac: boolean;
  /** The quick capture hotkey, once main has said which it is. */
  capture: CaptureShortcutState | undefined;
}

const press = (what: string, ...keys: string[]): ShortcutEntry => ({
  keys,
  what,
});

const type = (what: string, ...keys: string[]): ShortcutEntry => ({
  keys,
  typed: true,
  what,
});

/**
 * Every shortcut the main window has, by area. Command keys come from the
 * registry, so a command that gets a key shows here without a change; the
 * rest are listened for where they work (the editor, lists, the browser) and
 * written out here.
 */
export function shortcutGroups({
  commands,
  mac,
  capture,
}: ShortcutListOptions): ShortcutGroup[] {
  return [
    { title: 'Anywhere', entries: anywhere(commands, capture, mac) },
    { title: 'Search and commands', entries: PALETTE },
    { title: 'Writing in a page', entries: WRITING },
    { title: 'Find in a page', entries: findInPage(mac) },
    { title: 'Tables', entries: tables() },
    { title: 'Page tree', entries: PAGE_TREE },
    { title: 'Database tables', entries: DATABASE_TABLES },
    { title: 'Database boards, lists and galleries', entries: DATABASE_CARDS },
    { title: 'Database calendars and timelines', entries: DATABASE_DATES },
    { title: 'Database views', entries: DATABASE_VIEWS },
    { title: 'Database row properties', entries: ROW_PROPERTIES },
    { title: 'Tasks', entries: TASKS },
    { title: 'Calendar', entries: CALENDAR },
    { title: 'Mail', entries: MAIL },
    { title: 'Shared files on a project’s home', entries: SHARED_FILES },
    { title: 'Needs you', entries: NEEDS_YOU },
    { title: 'Settings', entries: SETTINGS },
    { title: 'Browser', entries: browser(mac) },
    { title: 'Comments', entries: COMMENTS },
    { title: 'Quick capture box', entries: CAPTURE_BOX },
    { title: 'Agents and chat', entries: AGENTS },
    { title: 'Tabs and lists', entries: TABS_AND_LISTS },
  ];
}

function anywhere(
  commands: readonly Command[],
  capture: CaptureShortcutState | undefined,
  mac: boolean,
): ShortcutEntry[] {
  const keyed = commands
    .flatMap(({ key, title }) => (key ? [press(title, keyName(key))] : []))
    .sort((a, b) => a.what.localeCompare(b.what));
  return [
    press('Search pages and tasks, and run commands', 'Mod-k'),
    ...keyed,
    press('Hide or show the sidebar', 'Mod-\\'),
    // As `browserShortcut` reads them; the mouse's back and forward buttons too.
    mac
      ? press('Go back, go forward', 'Mod-[', 'Mod-]')
      : press('Go back, go forward', 'Alt-ArrowLeft', 'Alt-ArrowRight'),
    press('Open Help', 'F1'),
    // The app menu's own keys (app-menu/template.ts).
    press('New page', 'Mod-n'),
    press('New window', 'Mod-Shift-n'),
    press('Open Settings', 'Mod-,'),
    ...(mac ? [] : [press('Open the menu', 'Alt', 'F10')]),
    captureEntry(capture),
    press('Close a menu, panel or dialog', 'Escape'),
  ];
}

/** The quick capture hotkey's line, which the user can change. */
export function captureEntry(
  capture: CaptureShortcutState | undefined,
): ShortcutEntry {
  const what = 'Quick capture: add a note or task from any app';
  // An Electron accelerator such as `Alt+Shift+Space`; `keyCaps` names its
  // keys for the platform.
  const keys =
    capture?.status === 'on' && capture.accelerator
      ? [capture.accelerator.replaceAll('+', '-')]
      : [];
  const entry = { keys, change: 'capture' as const };
  switch (capture?.status) {
    case 'taken':
      return { ...entry, what: `${what} (another app holds ${capture.label})` };
    case 'off':
      return { ...entry, what: `${what} (no shortcut set)` };
    default:
      return { ...entry, what };
  }
}

const PALETTE: readonly ShortcutEntry[] = [
  type('Show only commands', '>'),
  type('Find a task by its key', 'T-12'),
  press('Move through the results', 'ArrowUp', 'ArrowDown'),
  press('Open or run the highlighted one', 'Enter'),
  press('Join the highlighted event’s call', 'Alt-Enter'),
];

const WRITING: readonly ShortcutEntry[] = [
  type('Add a heading, list, table and more', '/'),
  type('Link a page or conversation', '[['),
  type('Mention a task (or type its key and a space)', '/task'),
  type('Inline equation, in TeX', '$x^2$'),
  type('Block equation (then a space)', '$$'),
  press('Bold', 'Mod-b'),
  press('Italic', 'Mod-i'),
  press('Underline', 'Mod-u'),
  press('Strikethrough', 'Mod-Shift-s'),
  press('Inline code', 'Mod-e'),
  press('Highlight', 'Mod-Shift-h'),
  press('Link the selected text', 'Mod-Shift-k'),
  press('Move to the toolbar above selected text', 'Alt-F10'),
  press('Normal text', 'Mod-Alt-0'),
  press('Heading 1 to 6', 'Mod-Alt-1…6'),
  press('Numbered list', 'Mod-Shift-7'),
  press('Bulleted list', 'Mod-Shift-8'),
  press('To-do list', 'Mod-Shift-9'),
  press('Quote', 'Mod-Shift-b'),
  press('Indent or outdent a list item', 'Tab', 'Shift-Tab'),
  press('Code block', 'Mod-Alt-c'),
  press('Inline equation', 'Mod-Shift-e'),
  press('Line break within a block', 'Shift-Enter', 'Mod-Enter'),
  press(
    'Move the block up or down',
    'Alt-Shift-ArrowUp',
    'Alt-Shift-ArrowDown',
  ),
  press(
    'Move the block to the next column, or beside the block above',
    'Alt-Shift-ArrowLeft',
    'Alt-Shift-ArrowRight',
  ),
  press('Undo', 'Mod-z'),
  press('Redo', 'Mod-Shift-z', 'Mod-y'),
  press('Ask AI to rewrite the selected text', 'Mod-Shift-j'),
  press('Make a task from the selected text', 'Mod-Shift-Enter'),
  press('Comment on the selected text', 'Mod-Alt-m'),
  press('Open a link', 'Mod-Click'),
  press('Open the selected page, task chip or equation', 'Enter'),
];

function tables(): ShortcutEntry[] {
  const keyed = TABLE_ACTIONS.flatMap(({ key, label }) =>
    key ? [press(label, key)] : [],
  );
  return [press('Next or previous cell', 'Tab', 'Shift-Tab'), ...keyed];
}

const PAGE_TREE: readonly ShortcutEntry[] = [
  press('Move between pages', 'ArrowUp', 'ArrowDown', 'Home', 'End'),
  press('Open the page', 'Enter'),
  press('Add a subpage', 'Insert', '+'),
  press('Move to the trash', 'Delete'),
  press('Move the page up or down', 'Alt-ArrowUp', 'Alt-ArrowDown'),
  press(
    'Nest it in the page above, or take it out',
    'Alt-ArrowRight',
    'Alt-ArrowLeft',
  ),
];

const DATABASE_TABLES: readonly ShortcutEntry[] = [
  press(
    'Move between cells',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
  ),
  press('First or last cell of the row', 'Home', 'End'),
  press('First or last row', 'Mod-Home', 'Mod-End'),
  press('Move ten rows at a time', 'PageUp', 'PageDown'),
  press('Next or previous row', 'j', 'k'),
  press('Open the row from its title, or edit the cell', 'Enter'),
  press('Edit the cell, or rename the row from its title', 'F2'),
  press('Open the row beside the table, or tick a checkbox', 'Space'),
  press('Open the row from beside the table', 'Mod-Enter'),
  press('Clear the cell', 'Delete', 'Backspace'),
  press(
    'Open the column’s menu: rename, type, move, hide, delete',
    'Shift-F10',
    'ContextMenu',
  ),
  press('Open the view’s filters', 'f'),
  press('Select or unselect the row', 'Mod-Click', 'Shift-Space', 'x'),
  press('Select every row from the last one picked', 'Shift-Click'),
  press('Select rows up or down', 'Shift-ArrowUp', 'Shift-ArrowDown'),
  press('Select every row shown', 'Mod-a'),
  press('Undo the last change to selected rows', 'Mod-z'),
  press(
    'Clear the selection, close the row beside the table, then leave the table',
    'Escape',
  ),
];

const DATABASE_CARDS: readonly ShortcutEntry[] = [
  press(
    'Move between cards',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'j',
    'k',
  ),
  press('Open the row as a page', 'Enter'),
  press('Open the row beside the view', 'Space'),
  press(
    'Move the card to the previous or next column of a board',
    'Alt-ArrowLeft',
    'Alt-ArrowRight',
  ),
  press(
    'Move the card to the previous or next group of a list, or board row',
    'Alt-ArrowUp',
    'Alt-ArrowDown',
  ),
  press(
    'Open the card’s menu: open, move to a group, delete',
    'Shift-F10',
    'ContextMenu',
  ),
  press('Move the row to the trash', 'Delete'),
  press('Leave the cards', 'Escape'),
];

const DATABASE_DATES: readonly ShortcutEntry[] = [
  press(
    'Move between rows: in the day, to the next day, or row to row',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
  ),
  press('Open the row as a page', 'Enter'),
  press('Open the row beside the view', 'Space'),
  press(
    'Move the row a day earlier or later',
    'Alt-ArrowLeft',
    'Alt-ArrowRight',
  ),
  press('Move the row a week earlier or later', 'Alt-ArrowUp', 'Alt-ArrowDown'),
  press(
    'Timeline: move the row’s end a day earlier or later',
    'Alt-Shift-ArrowLeft',
    'Alt-Shift-ArrowRight',
  ),
  press(
    'Open the row’s menu: open, remove the date, delete',
    'Shift-F10',
    'ContextMenu',
  ),
  press('Move the row to the trash', 'Delete'),
  press('Leave the calendar or timeline', 'Escape'),
];

const DATABASE_VIEWS: readonly ShortcutEntry[] = [
  press('Move between the views', 'ArrowLeft', 'ArrowRight', 'Home', 'End'),
  press('Rename the view', 'F2'),
  press('Open the view’s menu', 'Shift-F10', 'ContextMenu'),
  press(
    'Move the view left or right',
    'Mod-Shift-PageUp',
    'Mod-Shift-PageDown',
  ),
  press('Move a sort up or down in Sort', 'Alt-ArrowUp', 'Alt-ArrowDown'),
];

const ROW_PROPERTIES: readonly ShortcutEntry[] = [
  press('Move between values', 'ArrowUp', 'ArrowDown', 'Home', 'End'),
  press('Edit the value', 'Enter', 'F2'),
  press('Take the value off', 'Delete'),
  press('Open the property’s menu: rename, type, move, delete', 'Shift-F10'),
  press('Move the property up or down', 'Alt-ArrowUp', 'Alt-ArrowDown'),
];

const TASKS: readonly ShortcutEntry[] = [
  press('Next or previous task (list, board, table)', 'j', 'k'),
  press('Next or previous task, on a task’s key', 'ArrowDown', 'ArrowUp'),
  press('Open the task, its title ready to edit', 'Enter'),
  press('Back to the list from an open task’s title', 'Escape'),
  press('Set the status of the task, or of the selected tasks', 's'),
  press('Set the priority', 'p'),
  press('Set the due date in the date picker (type fri or 14 dec)', 'd'),
  press('Add or take off a label', 'l'),
  press('Move to a project', 'm'),
  press('List what you can do with the task', 'Mod-k'),
  press(
    'Board: move between cards',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
  ),
  press(
    'Board: move the card',
    'Alt-ArrowUp',
    'Alt-ArrowDown',
    'Alt-ArrowLeft',
    'Alt-ArrowRight',
  ),
  press(
    'Table: move the column (on its header)',
    'Alt-ArrowLeft',
    'Alt-ArrowRight',
  ),
  press('Calendar: move the task a day', 'Alt-ArrowLeft', 'Alt-ArrowRight'),
  press('Calendar: move the task a week', 'Alt-ArrowUp', 'Alt-ArrowDown'),
  press('Finish or reopen the task, on its status circle', 'Space'),
  press('Select or unselect a task', 'Mod-Click', 'Shift-Space', 'x'),
  press('Select every task from the last one clicked', 'Shift-Click'),
  press('Select every task shown', 'Mod-a'),
  press('Clear the selection', 'Escape'),
  press(
    'Undo the last change to the selected tasks, or a delete just made',
    'Mod-z',
  ),
  press('Add the task to Today, or remove it', 'Mod-t'),
  press('Today: move the task up or down', 'Alt-ArrowUp', 'Alt-ArrowDown'),
  press('Today: take the task out of Today', 'Delete'),
  press('Comment on the open task', 'Mod-Alt-m'),
  press('Send the comment, or save the one you are editing', 'Mod-Enter'),
  press('Stop editing a comment, leaving it as it was', 'Escape'),
];

/** As `browserShortcut` reads them: back and forward differ on macOS. */
function browser(mac: boolean): ShortcutEntry[] {
  return [
    press('New tab', 'Mod-t'),
    press('Close the tab', 'Mod-w'),
    press('Reopen the tab you closed last', 'Mod-Shift-t'),
    // Ctrl on macOS too, as `browserShortcut` reads it.
    press('Next or previous tab', 'Control-Tab', 'Control-Shift-Tab'),
    press('Go to tab 1 to 8, or the last tab', 'Mod-1…8', 'Mod-9'),
    press('Select a range of tabs', 'Shift-ArrowLeft', 'Shift-ArrowRight'),
    press('Move focus along the tabs', 'Mod-ArrowLeft', 'Mod-ArrowRight'),
    press('Add or remove the focused tab from the selection', 'Mod-Space'),
    press(
      'Open the tab menu to pin, mute or close',
      'Shift-F10',
      'ContextMenu',
    ),
    press('Close a tab, or open a link behind this one', 'Middle click'),
    press('Go to the address bar', 'Mod-l'),
    press('Reload', 'Mod-r', 'F5'),
    mac ? press('Back', 'Mod-[') : press('Back', 'Alt-ArrowLeft'),
    mac ? press('Forward', 'Mod-]') : press('Forward', 'Alt-ArrowRight'),
    press('Find in the page', 'Mod-f'),
    press('Find: next or previous match', 'Enter', 'Shift-Enter'),
    press('Find: close', 'Escape'),
    press('Zoom in, zoom out', 'Mod-Plus', 'Mod-Minus'),
    press('Back to 100%', 'Mod-0'),
    press('Print the page', 'Mod-p'),
    press('On a new tab: remove the top site', 'Delete'),
  ];
}

/** As `findKeyAction` reads them: Cmd+H hides the app on macOS. */
function findInPage(mac: boolean): ShortcutEntry[] {
  return [
    press('Find in the page or task description', 'Mod-f'),
    press('Find and replace', replaceKey(mac)),
    press('Find: next or previous match', 'Enter', 'Shift-Enter'),
    press('Replace: this match', 'Enter'),
    press('Replace: every match', 'Mod-Alt-Enter'),
    press('Find: close', 'Escape'),
  ];
}

const COMMENTS: readonly ShortcutEntry[] = [
  press('Post a comment or reply', 'Mod-Enter'),
  press('Cancel it', 'Escape'),
];

const CAPTURE_BOX: readonly ShortcutEntry[] = [
  press('Save', 'Enter'),
  press('Switch between note and task', 'Tab'),
  type('Send a note to a page', '>'),
  type("Send a note to a project's Inbox", '#'),
  press('Add the web page in front (and its selected text)', 'Mod-l'),
  press('Add a copied picture', 'Mod-v'),
  press('Close', 'Escape'),
];

const TABS_AND_LISTS: readonly ShortcutEntry[] = [
  press(
    'Browser tabs and saved views: next or previous',
    'ArrowLeft',
    'ArrowRight',
  ),
  press('Saved views: first or last', 'Home', 'End'),
];

/** Listened for in the Calendar view (`CALENDAR_KEYS` in calendar-view/calendar-range.ts). */
const CALENDAR: readonly ShortcutEntry[] = [
  press('Previous or next day, week or month', 'ArrowLeft', 'ArrowRight'),
  press('Today', 't'),
  press('Show a day, a week or a month', 'd', 'w', 'm'),
  press('On a task: move it a day', 'Alt-ArrowLeft', 'Alt-ArrowRight'),
  press('On a task: move it a week', 'Alt-ArrowUp', 'Alt-ArrowDown'),
];

/**
 * Listened for in the Mail view (`MOVE_KEYS` in mail/move-keys.ts,
 * `MAIL_KEYS` in mail/message-moves.ts and `REPLY_KEYS` in mail/reply-keys.ts).
 */
const SHARED_FILES: readonly ShortcutEntry[] = [
  press('Next or previous file', 'ArrowDown', 'ArrowUp'),
  press('Pick more files', 'Shift-ArrowDown', 'Shift-ArrowUp', 'Mod-Space'),
  press('Pick every file', 'Mod-a'),
  press('Open the file, or go into the folder', 'Enter'),
  press('Show it in the system’s file manager', 'Shift-Enter'),
  press('Up a level', 'Backspace', 'Alt-ArrowUp'),
  press('Rename', 'F2'),
  press('Move to the trash (Undo in the notice)', 'Delete', 'Mod-Backspace'),
  press('New folder', 'Mod-Alt-n'),
  press('Paste files or a screenshot into the folder', 'Mod-v'),
];

const MAIL: readonly ShortcutEntry[] = [
  press('Next or previous conversation', 'j', 'k'),
  press('In the list: next or previous conversation', 'ArrowDown', 'ArrowUp'),
  press('Open the conversation', 'Enter', 'o'),
  press('Back to the list', 'Escape'),
  press('Write a new mail', 'c'),
  press('Search mail', '/'),
  press('Reply to the message', 'r'),
  press('Reply to everyone on the message', 'a'),
  press('Forward the message', 'f'),
  press('Archive the conversation', 'e'),
  press('Delete the conversation (moves it to Trash)', 'Delete'),
  press('Move the conversation to another folder', 'v'),
  press('Mark the conversation unread', 'u'),
  press('Snooze the conversation until later', 'h'),
  press('Unsubscribe from the conversation’s mailing list', 'Mod-u'),
  press('Next or previous folder, in the folder list', 'ArrowUp', 'ArrowDown'),
];

const NEEDS_YOU: readonly ShortcutEntry[] = [
  press('Next or previous item', 'j', 'k'),
  press('In the list: next or previous item', 'ArrowDown', 'ArrowUp'),
  press('Allow once', 'a'),
  press('Deny, with the note if you typed one', 'd'),
  press('Open the run', 'o'),
  press('Mark done, or every item selected', 'e'),
  press('Mark read or unread, or every item selected', 'u'),
  press('Select or unselect the item', 'Mod-Click', 'x'),
  press('Select every item from the last one picked', 'Shift-Click'),
  press('Select every item shown', 'Mod-a'),
  press('Clear the selection, then back to the list', 'Escape'),
];

const SETTINGS: readonly ShortcutEntry[] = [
  press('Search Settings', 'Mod-f'),
  press('Move through the settings found', 'ArrowDown', 'ArrowUp'),
  press('Open the first setting found', 'Enter'),
  press('Clear the search', 'Escape'),
];

const AGENTS: readonly ShortcutEntry[] = [
  press('Start a run, send a reply, or start an improvement', 'Mod-Enter'),
  press('In Agent runs: find runs', 'Mod-f'),
  press('In the Assistant: search conversations', 'Mod-f'),
  press("A run's changes: next or previous file", 'n', 'p'),
  press(
    "A run's changes: pick a line, or more with Shift",
    'ArrowUp',
    'ArrowDown',
  ),
  press("A run's changes: comment on the lines picked", 'Enter', 'c'),
  press('Send to the assistant', 'Enter'),
  press('New line in the assistant', 'Shift-Enter'),
  press('Attach files to a question', 'Mod-u'),
  press('Attach a page, task or conversation to a question', '@'),
  press('Edit your last question, in an empty question box', 'ArrowUp'),
  press('Stop editing a question', 'Escape'),
];

const MAC_NAMES: Record<string, string> = {
  Mod: '⌘',
  Alt: '⌥',
  Shift: '⇧',
  Control: '⌃',
  Command: '⌘',
  Super: '⌘',
};

const NAMES: Record<string, string> = {
  Mod: 'Ctrl',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Escape: 'Esc',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  ContextMenu: 'Menu',
  Click: 'click',
  // A minus would split the combination.
  Plus: '+',
  Minus: '−',
  // Electron's accelerator names, from the quick capture hotkey.
  Control: 'Ctrl',
  Command: 'Win',
  Super: 'Win',
};

/**
 * The keys of one combination as they read on this platform, each its own
 * key cap: `Mod-Alt-ArrowUp` is Ctrl, Alt, ↑ (⌘, ⌥, ↑ on macOS).
 */
export function keyCaps(keys: string, mac: boolean): string[] {
  return keys.split('-').map((part) => {
    const name = (mac ? MAC_NAMES[part] : undefined) ?? NAMES[part] ?? part;
    return name.length === 1 ? name.toUpperCase() : name;
  });
}
