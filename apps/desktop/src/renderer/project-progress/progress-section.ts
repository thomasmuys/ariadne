import type { Task } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { dueText } from '../task-fields.ts';
import type { ProjectProgress, Tally } from './progress.ts';

export interface ProgressSectionOptions {
  /** The progress to show, or undefined while tasks are still loading. */
  progress: ProjectProgress | undefined;
  /** The user's day, `YYYY-MM-DD`, for due dates. */
  today: string;
  openTask(id: string): void;
}

/** `3 of 8 done`, as the bar's name and the line beside it say it. */
export function tallyText({ done, total }: Tally): string {
  return `${done} of ${total} done`;
}

/** A thin bar of how much of `tally` is done, named for screen readers. */
function bar(tally: Tally, name: string): HTMLProgressElement {
  const element = el('progress', {
    className: 'task-progress-bar',
    max: Math.max(tally.total, 1),
    value: tally.done,
  });
  element.setAttribute('aria-label', name);
  return element;
}

/** A row that opens task `task`, keeping focus across redraws by its key. */
function taskRow(
  task: Task,
  openTask: (id: string) => void,
  ...rest: HTMLElement[]
): HTMLLIElement {
  const row = button('', () => openTask(task.id), { className: 'home-item' });
  row.dataset.focusKey = `progress:${task.id}`;
  row.append(
    el('span', { className: 'task-key', textContent: task.key }),
    el('span', {
      className: 'home-task-title',
      textContent: task.title || 'Untitled task',
    }),
    ...rest,
  );
  return el('li', {}, row);
}

function epicList(
  progress: ProjectProgress,
  openTask: (id: string) => void,
): HTMLElement {
  const list = el('ul', { className: 'home-progress-list' });
  list.setAttribute('aria-label', 'Epics');
  for (const { epic, ...tally } of progress.epics) {
    const name = `${epic.title || 'Untitled task'}: ${tallyText(tally)}`;
    list.append(
      taskRow(
        epic,
        openTask,
        bar(tally, name),
        el('span', {
          className: 'home-progress-count',
          textContent: `${tally.done}/${tally.total}`,
        }),
      ),
    );
  }
  return list;
}

function dueList(
  { due }: ProjectProgress,
  today: string,
  openTask: (id: string) => void,
): HTMLElement[] {
  const head = el('h3', { textContent: 'Due this week ' });
  head.append(
    el('span', { className: 'home-count', textContent: String(due.length) }),
  );
  if (due.length === 0)
    return [head, el('p', { className: 'hint', textContent: 'Nothing due.' })];
  const list = el('ul', { className: 'home-progress-list' });
  list.setAttribute('aria-label', 'Due this week');
  for (const task of due) {
    const day = task.dueDate ?? today;
    const late = day < today;
    list.append(
      taskRow(
        task,
        openTask,
        el('span', {
          className: late ? 'home-due overdue' : 'home-due',
          textContent: late
            ? `Overdue, ${dueText(day, today)}`
            : dueText(day, today),
        }),
      ),
    );
  }
  return [head, list];
}

/**
 * The Progress section of a project's home: tasks done against open, a bar
 * per epic, and what is due this week.
 */
export function progressSection({
  progress,
  today,
  openTask,
}: ProgressSectionOptions): HTMLElement {
  const section = el('section', { className: 'home-section home-progress' });
  section.append(el('h2', { textContent: 'Progress' }));
  if (!progress) {
    section.append(el('p', { className: 'hint', textContent: 'Loading…' }));
    return section;
  }
  if (progress.total === 0 && progress.epics.length === 0) {
    section.append(
      el('p', {
        className: 'hint',
        textContent: 'No tasks yet. Tasks you add to this project show here.',
      }),
    );
    return section;
  }
  const open = progress.total - progress.done;
  const summary = el('p', { className: 'home-progress-summary' });
  summary.append(
    bar(progress, `Tasks: ${tallyText(progress)}`),
    el('span', {
      textContent: `${progress.done} of ${progress.total} tasks done · ${open} open`,
    }),
  );
  section.append(summary);
  if (progress.epics.length > 0) section.append(epicList(progress, openTask));
  section.append(...dueList(progress, today, openTask));
  return section;
}
