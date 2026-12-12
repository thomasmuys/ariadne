/**
 * What the user just did, as tips hear it. Features say what happened with
 * `didAction`; the tips coach (`coach.ts`) counts it, shows a tip once an
 * action shows the tip would help, and marks a tip learned once the user
 * does what it suggests. Saying it costs a DOM event and nothing more, so a
 * feature never needs to know which tips exist.
 */
export type TipAction =
  /** A page opened by clicking or pressing Enter on it in the sidebar. */
  | 'page-opened-from-tree'
  | 'page-created'
  /** A page dragged or moved with Alt+arrow keys in the tree. */
  | 'page-moved'
  /** A block chosen from the slash menu. */
  | 'slash-menu-used'
  /** A link added with `[[`. */
  | 'page-link-added'
  /** A message archived, deleted or marked unread with the reader's button. */
  | 'mail-button-used'
  /** The same with E, Delete or U. */
  | 'mail-key-used'
  /** A conversation snoozed with the reader's Snooze button. */
  | 'mail-snooze-button-used'
  /** Snooze opened with H. */
  | 'mail-snooze-key-used'
  /** A reply, reply to all or forward started with its button. */
  | 'mail-reply-button-used'
  /** The same with R, A or F. */
  | 'mail-reply-key-used'
  /** A conversation opened by clicking its row. */
  | 'mail-row-clicked'
  /** Mail moved around with J, K, Enter, O, Escape, C or /. */
  | 'mail-move-key-used'
  /** An item in Needs you picked by clicking its row. */
  | 'needs-you-row-clicked'
  /** Needs you used with J, K, A, D, O, E, U, X or Escape. */
  | 'needs-you-key-used'
  /** One item in Needs you marked done from its own pane. */
  | 'needs-you-marked-done'
  /** Two or more items in Needs you selected to act on together. */
  | 'needs-you-picked'
  /** One task's priority, due date or other field set from its own control. */
  | 'task-field-set'
  /** Two or more tasks selected for a change to all of them. */
  | 'tasks-selected'
  /** A task reached or changed by its key in Tasks: J, K, S, P, D, L or M. */
  | 'task-key-used'
  /** A mark, link or Turn into used from the toolbar over selected text. */
  | 'format-bar-used'
  /** Selected text formatted by its key (Ctrl+B, Ctrl+Shift+K…). */
  | 'format-key-used'
  /** The Calendar view turned with its Previous, Today or Next button. */
  | 'calendar-button-used'
  /** The same with T or an arrow key, or a range picked with D, W or M. */
  | 'calendar-key-used'
  /** A kind, project or day picked from the chips under the search box. */
  | 'search-chip-picked'
  /** A filter such as `page:` or `#Project` typed into the search box. */
  | 'search-filter-typed'
  /** A run's work sent back for changes with a typed reply alone. */
  | 'run-sent-back'
  /** A comment added on lines of a run's changes. */
  | 'run-line-commented'
  /** Ask AI opened from the toolbar over selected text. */
  | 'ask-ai-bar-used'
  /** Ask AI opened by its key, Ctrl+Shift+J. */
  | 'ask-ai-key-used'
  /** A task put in Today or taken out with its Today button. */
  | 'today-button-used'
  /** A task put in Today or taken out with Ctrl+T. */
  | 'today-key-used'
  /** The assistant's last question edited with its Edit button. */
  | 'question-edit-button-used'
  /** The same with ↑ in an empty question box. */
  | 'question-edit-key-used'
  /** A database row opened as a page from its table. */
  | 'database-row-opened'
  /** A database row opened beside its table. */
  | 'database-row-peeked'
  /** A value set in a cell of a database's table, for one row. */
  | 'database-value-set'
  /** Two or more rows of a database's table selected (#998). */
  | 'database-rows-selected'
  /** A card dragged to another group of a board or list (#909). */
  | 'database-card-dragged'
  /** A card moved to another group with Alt and an arrow key (#909). */
  | 'database-card-moved-by-key'
  /** A row dragged to another day on a database's calendar or timeline (#910). */
  | 'database-date-dragged'
  /** The same with Alt and an arrow key, or from Ctrl+K. */
  | 'database-date-moved-by-key'
  /** A command run by its key: `key:today.open`; `key:search` for Ctrl+K. */
  | `key:${string}`
  /** A sidebar row clicked: `row:chat`, `row:today`. */
  | `row:${string}`;

const EVENT = 'ariadne:did';

export function didAction(action: TipAction): void {
  document.dispatchEvent(new CustomEvent<TipAction>(EVENT, { detail: action }));
}

/** Calls `listener` for every action, until the returned function is called. */
export function onAction(listener: (action: TipAction) => void): () => void {
  const handler = (event: Event) =>
    listener((event as CustomEvent<TipAction>).detail);
  document.addEventListener(EVENT, handler);
  return () => document.removeEventListener(EVENT, handler);
}
