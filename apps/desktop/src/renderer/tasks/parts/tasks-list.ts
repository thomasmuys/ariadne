import type { BulkTaskChange, Task, TaskStatus } from '@ariadne/contracts';
import type { NewTaskTarget } from '../../new-task.ts';
import type { TaskControls } from '../task-controls.ts';
import { statusMark } from '../../task-marks/task-marks.ts';
import { markSelected } from '../../task-selection/task-selection.ts';
import { foldedGroups, setFolded } from '../folded-groups.ts';
import { isFiltered } from '../task-fields.ts';
import { listGroups, shownGroups, type ListGroup } from '../task-groups.ts';
import { openKeyButton, scoped, type TasksContext } from '../tasks-context.ts';
import {
  createVirtualList,
  markPosition,
  type VirtualList,
} from '../../virtual-list/virtual-list.ts';
import { createListDrops } from './list-drops.ts';
import { createListGroupHead, type ListGroupHead } from './list-group-head.ts';
import { createRowDelete } from './row-delete.ts';

export interface TasksListOptions {
  context: TasksContext;
  controls: TaskControls;
  /** Drops what the view keeps of a deleted task's description. */
  forget(id: string): void;
  /** The field that adds tasks; focus goes there when no row is left. */
  add: HTMLElement;
  /** Starts adding a task in a group, from its +. */
  addIn(target: TaskStatus | NewTaskTarget): void;
  /** Changes tasks as the selection's bar does, so Ctrl+Z takes it back. */
  change(change: BulkTaskChange, ids: readonly string[]): void;
  /** Draws what waited for a drag to end. */
  drawWaiting(): void;
}

export interface TasksList {
  readonly element: HTMLElement;
  /** Draws a section per group, or nothing when another layout shows. */
  render(): void;
  /** Draws a task's row and scrolls to it; false if the list doesn't show it. */
  reveal(id: string): boolean;
  /** The task being dragged, if any; redraws wait while one is. */
  readonly dragging: string | undefined;
  /** Ends a drag whose end the row never heard. */
  endStrayDrag(): void;
  /** Folds or unfolds every group shown. */
  foldAll(folded: boolean): void;
}

/** One group: its head, and its rows, of which long lists draw those in view. */
interface Section {
  element: HTMLElement;
  head: ListGroupHead;
  list: HTMLUListElement;
  rows: VirtualList<Task>;
  /** The group as last drawn. */
  group: ListGroup;
  /** How many tasks it lists, drawn or not. */
  size: number;
}

/**
 * The tasks as a list (#820): one section per group of the grouping chosen
 * under Display (status by default), each headed by its name, count and a +
 * that adds a task there, and folding on a click of its head. Per task its
 * status circle (a press picks a status, Space finishes or reopens it), its
 * title (edited in place), its fields and a delete button that asks twice.
 * Dragging a task's key to another group sets the field grouped by.
 */
export function createTasksList(options: TasksListOptions): TasksList {
  const { context, controls, addIn } = options;
  const element = document.createElement('div');
  element.className = 'task-sections';
  /** Sections by grouping and group key. */
  const sections = new Map<string, Section>();
  let made = 0;
  /** The group each task shows in first; a label grouping repeats some. */
  let firstGroup = new Map<string, string>();

  const remove = createRowDelete(options);
  const drops = createListDrops({
    context,
    root: element,
    change: options.change,
    drawWaiting: options.drawWaiting,
  });

  function sectionFor(group: ListGroup): Section {
    const grouping = context.filters.listGroup;
    const id = `${grouping}|${group.key}`;
    const known = sections.get(id);
    if (known) return known;
    const section = document.createElement('section');
    section.className = 'task-status';
    section.dataset.group = group.key;
    if (group.status) section.dataset.status = group.status;
    made += 1;
    // A status keeps the id its + has always been found by.
    const titleId = group.status ? `tasks-${group.status}` : `tasks-g${made}`;
    const list = document.createElement('ul');
    list.id = `${titleId}-rows`;
    const head = createListGroupHead({
      id: titleId,
      listId: list.id,
      fold: () => toggleFold(shown.group),
      add: () => addIn(targetOf(shown.group)),
    });
    list.setAttribute('aria-labelledby', titleId);
    section.append(head.element, list);
    const shown: Section = {
      element: section,
      head,
      list,
      group,
      size: 0,
      rows: createVirtualList<Task>({
        container: list,
        key: (task) => task.id,
        // Only some rows are drawn: each tells its place in the whole list.
        render: (task, index) =>
          markPosition(row(task, shown), index, shown.size),
        spacer: () => document.createElement('li'),
        // The dragged row stays drawn while the list scrolls under it.
        keep: () => [drops.dragging],
        // A one-line row of `.task` in tasks.css, as drawn: 40 px with its hairline.
        rowHeight: 40,
      }),
    };
    drops.accept(shown);
    sections.set(id, shown);
    return shown;
  }

  /** Where a group's + puts a new task. */
  function targetOf(group: ListGroup): NewTaskTarget {
    const probe = group.moveIn;
    return {
      name: group.name,
      ...(group.status ? { status: group.status } : {}),
      place: (task) => {
        const move = probe(task);
        if (move && 'fields' in move) context.setFields(task, move.fields);
      },
    };
  }

  function toggleFold(group: ListGroup): void {
    const folded = foldedGroups(context).has(group.key);
    setFolded(context, [group.key], !folded);
    context.announce(`${group.name} ${folded ? 'shown' : 'folded'}.`);
    render();
  }

  function row(task: Task, section: Section): HTMLLIElement {
    const item = document.createElement('li');
    item.className = 'task';
    item.dataset.id = task.id;
    item.dataset.status = task.status;

    const status = statusMark(task, (to) => context.move(task.id, to));
    status.dataset.focusKey = `${task.id}:status`;

    const key = openKeyButton(context, task);
    // The key drags the task, to another group or to Today in the sidebar;
    // the title stays selectable.
    drops.draggable(key, task, section);
    const title = controls.titleInput(task);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'icon';
    del.textContent = '×';
    del.dataset.focusKey = `${task.id}:delete`;
    del.setAttribute('aria-label', `Delete ${task.key}`);
    del.addEventListener('click', () => remove(del, task));

    const { priority, due, labelButton } = controls.fieldControls(
      task,
      task.id,
    );
    // The title, with the Epic badge, parent and progress under it.
    const main = document.createElement('div');
    main.className = 'task-main';
    main.append(title);
    const marks = controls.treeBadges(task);
    if (marks.length > 0) {
      const tree = document.createElement('div');
      tree.className = 'task-tree';
      tree.append(...marks);
      main.append(tree);
    }
    // The controls wrap as one group under the title in a narrow window.
    const fields = document.createElement('div');
    fields.className = 'task-row-fields';
    fields.append(labelButton, priority, due, del);
    item.append(status, key, main, fields);
    markSelected(context, item, key);
    // A copy in a later label group gets keys of its own, so a redraw puts
    // the keyboard back on the copy it was on, not on the first one.
    const first = firstGroup.get(task.id);
    if (first !== undefined && first !== section.group.key) {
      for (const control of item.querySelectorAll<HTMLElement>(
        '[data-focus-key]',
      )) {
        const at = control.dataset.focusKey!.indexOf(':');
        const own = control.dataset.focusKey!;
        control.dataset.focusKey = `${own.slice(0, at)}~${section.group.key}${own.slice(at)}`;
      }
    }
    return item;
  }

  /** Each group's count, or how many show of how many when filtered. */
  function counts(groups: readonly ListGroup[]): Map<string, string> {
    const filtered = isFiltered(context.filters);
    const totals = filtered
      ? new Map(
          listGroups(context, scoped(context)).map((g) => [
            g.key,
            g.tasks.length,
          ]),
        )
      : undefined;
    return new Map(
      groups.map((g) => {
        const total = totals?.get(g.key) ?? g.tasks.length;
        return [
          g.key,
          filtered && total > 0
            ? `${g.tasks.length} of ${total}`
            : String(total),
        ];
      }),
    );
  }

  /** Puts the sections of `wanted` in place, in order, and drops the rest. */
  function arrange(wanted: readonly Section[]): void {
    for (const [id, section] of sections) {
      if (wanted.includes(section)) continue;
      section.rows.dispose();
      section.element.remove();
      sections.delete(id);
    }
    // Only sections out of place move, so a focused row keeps the keyboard.
    wanted.forEach((section, at) => {
      if (element.children[at] !== section.element) {
        element.insertBefore(section.element, element.children[at] ?? null);
      }
    });
  }

  function render(): void {
    element.hidden = context.layout !== 'list';
    if (context.layout !== 'list') {
      for (const { rows } of sections.values()) rows.setItems([]);
      return;
    }
    const groups = shownGroups(context);
    const folded = foldedGroups(context);
    const texts = counts(groups);
    const plain = context.filters.listGroup === 'none';
    firstGroup = new Map();
    for (const group of groups) {
      if (!plain && folded.has(group.key)) continue;
      for (const task of group.tasks) {
        if (!firstGroup.has(task.id)) firstGroup.set(task.id, group.key);
      }
    }
    element.dataset.grouping = context.filters.listGroup;
    const wanted = groups.map((group) => sectionFor(group));
    arrange(wanted);
    groups.forEach((group, at) => {
      const section = wanted[at];
      if (!section) return;
      const isFolded = !plain && folded.has(group.key);
      section.group = group;
      section.head.element.hidden = plain;
      section.head.draw(group, texts.get(group.key) ?? '', isFolded);
      section.element.dataset.folded = String(isFolded);
      section.list.hidden = isFolded;
      section.size = group.tasks.length;
      section.rows.setItems(isFolded ? [] : group.tasks);
    });
  }

  return {
    element,
    render,
    reveal(id) {
      if (element.hidden) return false;
      return [...sections.values()].some(
        ({ rows, list }) => !list.hidden && rows.reveal(id) !== undefined,
      );
    },
    get dragging() {
      return drops.dragging;
    },
    endStrayDrag: () => drops.endStray(),
    foldAll(fold) {
      const keys = shownGroups(context).map((group) => group.key);
      setFolded(context, keys, fold);
      context.announce(fold ? 'Every group folded.' : 'Every group shown.');
      render();
    },
  };
}
