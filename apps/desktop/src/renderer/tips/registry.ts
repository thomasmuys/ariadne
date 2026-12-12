import type { TipAction } from './actions.ts';

/**
 * A tip Ariadne shows once, when something the user did says it would help.
 * A feature may add one here (AGENTS.md): what makes it useful, what shows
 * it is learned, its words and the Help section that says more.
 */
export interface Tip {
  /** Stable and unique: it names the tip in saved state. */
  id: string;
  /** Shown once `action` happened `count` times. */
  when: { action: TipAction; count: number };
  /** Doing this means the user knows it: the tip never shows again. */
  learnedBy: TipAction;
  /**
   * The words, with `{key:x}` for Ctrl plus x (⌘ on macOS), such as
   * `{key:k}`; the coach writes the key the way this computer shows it.
   */
  text: string;
  /** Where Help says more: a guide page and a heading on it. */
  guide: { page: string; anchor?: string };
  /**
   * The views the tip is about, by the main area's `data-view` (`page` for
   * a page), or `anywhere` for a key that works everywhere. It shows only
   * there, and goes when the user leaves.
   */
  where: readonly string[] | 'anywhere';
}

/** Every tip, in the order they are offered when several could show. */
export const TIPS: readonly Tip[] = [
  {
    id: 'search-key',
    when: { action: 'page-opened-from-tree', count: 5 },
    learnedBy: 'key:search',
    text: 'Press {key:k} and type a few letters to open any page, task or command.',
    guide: { page: 'use/search' },
    where: 'anywhere',
  },
  {
    id: 'review-comments',
    when: { action: 'run-sent-back', count: 2 },
    learnedBy: 'run-line-commented',
    text: 'Press a line number in a run’s changes to comment on that line. Send review sends all your comments at once.',
    guide: { page: 'use/agent-runs', anchor: 'comment-on-the-changes' },
    where: ['runs'],
  },
  {
    id: 'slash-menu',
    when: { action: 'page-created', count: 2 },
    learnedBy: 'slash-menu-used',
    text: 'Type / in a page for headings, lists, tables, callouts and more.',
    guide: { page: 'use/pages', anchor: 'write' },
    where: ['page'],
  },
  {
    id: 'today-key',
    when: { action: 'row:today', count: 3 },
    learnedBy: 'key:today.open',
    text: "Press {key:d} to open today's note from anywhere.",
    guide: { page: 'use/home' },
    where: 'anywhere',
  },
  {
    id: 'assistant-key',
    when: { action: 'row:chat', count: 3 },
    learnedBy: 'key:assistant.toggle',
    text: 'Press {key:j} to open the assistant beside the page you are on.',
    guide: { page: 'use/assistant' },
    where: ['page'],
  },
  {
    id: 'page-links',
    when: { action: 'page-created', count: 4 },
    learnedBy: 'page-link-added',
    text: 'Type [[ and part of a title to link another page, or /task to mention a task.',
    guide: { page: 'use/pages', anchor: 'link-pages-tasks-and-conversations' },
    where: ['page'],
  },
  {
    id: 'move-pages',
    when: { action: 'page-created', count: 6 },
    learnedBy: 'page-moved',
    text: 'Drag pages in the sidebar to reorder or nest them. Alt+arrow keys work too.',
    guide: { page: 'use/pages', anchor: 'create-and-organise-pages' },
    where: ['page'],
  },
  {
    id: 'calendar-keys',
    when: { action: 'calendar-button-used', count: 4 },
    learnedBy: 'calendar-key-used',
    text: 'In the calendar, press ← and → to turn it, T for today, and D, W or M for a day, a week or a month.',
    guide: { page: 'use/calendar', anchor: 'move-around' },
    where: ['calendar'],
  },
  {
    id: 'mail-keys',
    when: { action: 'mail-button-used', count: 3 },
    learnedBy: 'mail-key-used',
    text: 'In Mail, press E to archive, Delete to delete and U to mark a message unread.',
    guide: { page: 'use/mail', anchor: 'archive-delete-move-and-mark-unread' },
    where: ['mail'],
  },
  {
    id: 'mail-snooze-key',
    when: { action: 'mail-snooze-button-used', count: 2 },
    learnedBy: 'mail-snooze-key-used',
    text: 'In Mail, press H to snooze a conversation until later.',
    guide: { page: 'use/mail', anchor: 'snooze-a-conversation' },
    where: ['mail'],
  },
  {
    id: 'mail-reply-keys',
    when: { action: 'mail-reply-button-used', count: 3 },
    learnedBy: 'mail-reply-key-used',
    text: 'In Mail, press R to reply, A to reply all and F to forward.',
    guide: { page: 'use/mail', anchor: 'reply-reply-all-and-forward' },
    where: ['mail'],
  },
  {
    id: 'mail-move-keys',
    when: { action: 'mail-row-clicked', count: 5 },
    learnedBy: 'mail-move-key-used',
    text: 'In Mail, press J and K to move between conversations, Enter to open one and Esc to go back to the list. C writes a new mail and / searches mail.',
    guide: { page: 'use/mail', anchor: 'work-from-the-keyboard' },
    where: ['mail'],
  },
  {
    id: 'needs-you-keys',
    when: { action: 'needs-you-row-clicked', count: 5 },
    learnedBy: 'needs-you-key-used',
    text: 'In Needs you, press J and K to move between items, A to allow, D to deny, O to open the run and E to mark it done.',
    guide: { page: 'use/needs-you', anchor: 'work-from-the-keyboard' },
    where: ['needs-you'],
  },
  {
    id: 'needs-you-pick-many',
    when: { action: 'needs-you-marked-done', count: 5 },
    learnedBy: 'needs-you-picked',
    text: 'In Needs you, select several items with X or Shift-click, or all of them with {key:a}, and mark them done or read at once.',
    guide: { page: 'use/needs-you', anchor: 'act-on-many-at-once' },
    where: ['needs-you'],
  },
  {
    id: 'change-many-tasks',
    when: { action: 'task-field-set', count: 8 },
    learnedBy: 'tasks-selected',
    text: 'Select several tasks with Shift-click or {key:a} and change them all at once from the bar.',
    guide: { page: 'use/tasks', anchor: 'change-several-tasks-at-once' },
    where: ['tasks'],
  },
  {
    id: 'format-keys',
    when: { action: 'format-bar-used', count: 4 },
    learnedBy: 'format-key-used',
    text: 'Press {key:b} for bold or {key:i} for italic without the toolbar. Each button shows its key when you point at it.',
    guide: { page: 'use/pages', anchor: 'format-text' },
    where: ['page'],
  },
  {
    id: 'search-filter-words',
    when: { action: 'search-chip-picked', count: 3 },
    learnedBy: 'search-filter-typed',
    text: 'Type page:, task: or mail: in the search box to narrow it without the mouse, or #project and after:monday.',
    guide: { page: 'use/search', anchor: 'narrow-a-search' },
    where: 'anywhere',
  },
  {
    id: 'ask-ai-key',
    when: { action: 'ask-ai-bar-used', count: 3 },
    learnedBy: 'ask-ai-key-used',
    text: 'Select text and press Shift with {key:j} to ask AI to rewrite it, without the toolbar.',
    guide: { page: 'use/pages', anchor: 'rewrite-with-ask-ai' },
    where: ['page'],
  },
  {
    id: 'today-task-key',
    when: { action: 'today-button-used', count: 2 },
    learnedBy: 'today-key-used',
    text: 'Press {key:t} on a task to add it to Today, or to take it out.',
    guide: { page: 'use/home', anchor: 'today' },
    where: ['tasks'],
  },
  {
    id: 'edit-question-key',
    when: { action: 'question-edit-button-used', count: 2 },
    learnedBy: 'question-edit-key-used',
    text: 'Press ↑ in an empty question box to edit your last question to the assistant.',
    guide: { page: 'use/assistant', anchor: 'edit-retry-or-ask-another-model' },
    where: ['chat', 'page'],
  },
  {
    id: 'task-keys',
    when: { action: 'task-field-set', count: 3 },
    learnedBy: 'task-key-used',
    text: 'Press J and K to move between tasks, then S, P, D, L or M to change the status, priority, due date, labels or project.',
    guide: { page: 'use/tasks', anchor: 'work-from-the-keyboard' },
    where: ['tasks'],
  },
  {
    id: 'shortcut-sheet',
    when: { action: 'key:search', count: 5 },
    learnedBy: 'key:shortcuts.show',
    text: 'Press {key:/} to see every keyboard shortcut.',
    guide: { page: 'reference/shortcuts' },
    where: 'anywhere',
  },
  {
    id: 'database-peek',
    when: { action: 'database-row-opened', count: 3 },
    learnedBy: 'database-row-peeked',
    text: 'Press Space on a row of a table to open it beside the table, then J and K to go through the rows.',
    guide: { page: 'use/databases', anchor: 'open-a-row' },
    where: ['page'],
  },
  {
    id: 'database-many-rows',
    when: { action: 'database-value-set', count: 8 },
    learnedBy: 'database-rows-selected',
    text: 'Select several rows with their boxes, Shift-click or {key:a}, then set a property on all of them from the bar under the table.',
    guide: { page: 'use/databases', anchor: 'change-many-rows-at-once' },
    where: ['page'],
  },
  {
    id: 'database-card-keys',
    when: { action: 'database-card-dragged', count: 3 },
    learnedBy: 'database-card-moved-by-key',
    text: 'Press Alt and an arrow key on a card to move it to the next group of a board or list, with Undo.',
    guide: { page: 'use/databases', anchor: 'board-list-and-gallery' },
    where: ['page'],
  },
  {
    id: 'database-date-keys',
    when: { action: 'database-date-dragged', count: 3 },
    learnedBy: 'database-date-moved-by-key',
    text: 'Press Alt and an arrow key on a row of a calendar or timeline to move it by a day or a week, with Undo.',
    guide: { page: 'use/databases', anchor: 'calendar-and-timeline' },
    where: ['page'],
  },
];

/** A tip's words with its keys written for this computer. */
export function tipText(tip: Tip, key: (letter: string) => string): string {
  return tip.text.replace(/\{key:(.)\}/g, (_match, letter: string) =>
    key(letter),
  );
}
