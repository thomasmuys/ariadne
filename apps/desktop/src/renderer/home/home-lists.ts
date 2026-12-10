import type { Shortcut, ShortcutTarget, Task } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { createEmptyState } from '../empty-state.ts';

/** Most recent items Home lists. */
export const HOME_RECENT = 8;

/** The pages and conversations of Recent that Home lists, latest first. */
export function recentItems(recent: readonly Shortcut[]): Shortcut[] {
  return recent.filter((item) => item.kind !== 'task').slice(0, HOME_RECENT);
}

/** Redraws inside `area`, then focuses the row (by `data-focus-key`) that had focus. */
export function keepingFocus(area: HTMLElement, redraw: () => void): void {
  const focused = area.contains(document.activeElement)
    ? (document.activeElement as HTMLElement).dataset.focusKey
    : undefined;
  redraw();
  if (focused) {
    area
      .querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focused)}"]`)
      ?.focus();
  }
}

/** A section of Home: an upper-case label and what it holds. */
export function homeSection(
  title: string,
  ...children: HTMLElement[]
): HTMLElement {
  return el(
    'section',
    { className: 'home-section' },
    el('h2', { textContent: title }),
    ...children,
  );
}

const hint = (text: string) =>
  el('p', { className: 'hint', textContent: text });

/** A list of rows that open something; `focusKey` finds a row after a redraw. */
function itemList(
  className: string,
  label: string,
  items: { focusKey: string; open(): void; parts: HTMLElement[] }[],
): HTMLUListElement {
  const list = el(
    'ul',
    { className },
    ...items.map(({ focusKey, open, parts }) => {
      const item = button('', open, { className: 'home-item' });
      item.dataset.focusKey = focusKey;
      item.append(...parts);
      return el('li', {}, item);
    }),
  );
  list.setAttribute('aria-label', label);
  return list;
}

function taskList(
  label: 'Overdue' | 'Due today',
  tasks: readonly Task[],
  open: (target: ShortcutTarget) => void,
): HTMLUListElement {
  // Every overdue task is late by a different amount; today's are all due today.
  const showDue = label === 'Overdue';
  return itemList(
    'home-tasks',
    label,
    tasks.map((task) => ({
      focusKey: `task:${task.id}`,
      open: () => open({ kind: 'task', id: task.id }),
      parts: [
        el('span', { className: 'task-key', textContent: task.key }),
        el('span', {
          className: 'home-task-title',
          textContent: task.title || 'Untitled task',
        }),
        ...(showDue && task.dueDate
          ? [
              el('span', {
                className: 'home-due',
                textContent: `Due ${task.dueDate}`,
              }),
            ]
          : []),
      ],
    })),
  );
}

export interface TaskSectionsOptions {
  /** Open tasks due before today, oldest first, and due today. */
  overdue: readonly Task[];
  due: readonly Task[];
  /** False until tasks have loaded once, so Home doesn't claim there are none. */
  ready: boolean;
  open(target: ShortcutTarget): void;
  openTasks(): void;
}

/** Overdue (when there are any) and Due today, or one empty state for both. */
export function taskSections({
  overdue,
  due,
  ready,
  open,
  openTasks,
}: TaskSectionsOptions): HTMLElement[] {
  if (!ready) return [homeSection('Due today', hint('Loading…'))];
  if (overdue.length + due.length === 0) {
    const empty = createEmptyState({
      compact: true,
      text: 'Nothing due today. Tasks show up here on the day they are due.',
      action: { label: 'Open tasks', run: openTasks },
    });
    return [homeSection('Due today', empty.element)];
  }
  const sections: HTMLElement[] = [];
  if (overdue.length > 0) {
    sections.push(homeSection('Overdue', taskList('Overdue', overdue, open)));
  }
  sections.push(
    homeSection(
      'Due today',
      due.length > 0
        ? taskList('Due today', due, open)
        : hint('Nothing due today.'),
    ),
  );
  return sections;
}

/**
 * Recent pages and conversations, or an empty state saying what goes here.
 * Undefined while Recent has not arrived yet.
 */
export function recentSection(
  recent: readonly Shortcut[] | undefined,
  open: (target: ShortcutTarget) => void,
): HTMLElement {
  if (!recent) return homeSection('Recent', hint('Loading…'));
  const items = recentItems(recent);
  if (items.length === 0) {
    const empty = createEmptyState({
      compact: true,
      text: 'Pages and conversations you open show up here.',
    });
    return homeSection('Recent', empty.element);
  }
  return homeSection(
    'Recent',
    itemList(
      'home-recent',
      'Recent',
      items.map((item) => ({
        focusKey: `${item.kind}:${item.id}`,
        open: () => open({ kind: item.kind, id: item.id }),
        parts: [
          el('span', {
            className: 'home-task-title',
            textContent: item.title || 'Untitled',
          }),
          ...(item.kind === 'conversation'
            ? [
                el('span', {
                  className: 'home-kind',
                  textContent: 'Conversation',
                }),
              ]
            : []),
        ],
      })),
    ),
  );
}
