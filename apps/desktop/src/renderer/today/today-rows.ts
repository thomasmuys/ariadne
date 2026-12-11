import type { Task } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { iconButton } from '../icons.ts';
import { dueText } from '../task-fields.ts';

/** What a row in Today can do. */
export interface TodayRowActions {
  openTask(id: string): void;
  /** Finishes the task, or opens it again. */
  finish(task: Task, done: boolean): void;
  /** Puts tasks in Today (`on`, keeping ones from yesterday) or takes them out. */
  set(ids: readonly string[], on: boolean): void;
  /** Puts task `id` at `index` among today's planned tasks. */
  move(id: string, index: number, planned: readonly Task[]): void;
}

/** The focus key of a row's main button, which a redraw finds again. */
export const rowKey = (id: string) => `today:${id}`;

/** "Due tomorrow", but "Due Fri" and "Due 3 Jan". */
const dueWord = (text: string) =>
  /^(Today|Tomorrow|Yesterday)$/.test(text) ? text.toLowerCase() : text;

/** The key, title and due date that open the task. */
function openButton(
  task: Task,
  today: string,
  actions: TodayRowActions,
): HTMLButtonElement {
  const open = button('', () => actions.openTask(task.id), {
    className: 'today-open',
  });
  open.dataset.focusKey = rowKey(task.id);
  open.append(
    el('span', { className: 'task-key', textContent: task.key }),
    el('span', {
      className: 'today-title',
      textContent: task.title || 'Untitled task',
    }),
  );
  if (task.dueDate && task.status !== 'done')
    open.append(
      el('span', {
        className: 'today-due',
        textContent: `Due ${dueWord(dueText(task.dueDate, today))}`,
      }),
    );
  return open;
}

/** Delete takes the task out; Alt+↑ ↓ moves it among `planned`. */
function rowKeys(
  open: HTMLElement,
  task: Task,
  planned: readonly Task[] | undefined,
  actions: TodayRowActions,
): void {
  open.setAttribute(
    'aria-keyshortcuts',
    planned ? 'Alt+ArrowUp Alt+ArrowDown Delete' : 'Delete',
  );
  open.addEventListener('keydown', (event) => {
    if (event.key === 'Delete') {
      event.preventDefault();
      actions.set([task.id], false);
      return;
    }
    if (!planned || !event.altKey || !/^Arrow(Up|Down)$/.test(event.key))
      return;
    event.preventDefault();
    const at = planned.indexOf(task) + (event.key === 'ArrowUp' ? -1 : 1);
    if (at >= 0 && at < planned.length) actions.move(task.id, at, planned);
  });
}

/**
 * A task in Today: a box to finish it, the button that opens it, Keep for
 * one from yesterday (`planned` undefined), and a button that takes it out.
 * `planned` is the list it sits in, for Alt+↑ ↓.
 */
export function todayRow(
  task: Task,
  { planned, today }: { planned?: readonly Task[] | undefined; today: string },
  actions: TodayRowActions,
): HTMLLIElement {
  const done = task.status === 'done';
  const box = el('input', { type: 'checkbox', checked: done });
  box.dataset.focusKey = `${rowKey(task.id)}:done`;
  box.setAttribute('aria-label', `${done ? 'Reopen' : 'Finish'} ${task.key}`);
  box.addEventListener('change', () => actions.finish(task, box.checked));
  const open = openButton(task, today, actions);
  rowKeys(open, task, planned, actions);
  const parts: HTMLElement[] = [box, open];
  if (!planned) {
    const keep = button('Keep', () => actions.set([task.id], true), {
      className: 'quiet small',
    });
    keep.setAttribute('aria-label', `Keep ${task.key} for today`);
    parts.push(keep);
  }
  const remove = iconButton('close', `Remove ${task.key} from Today`, 'Delete');
  remove.addEventListener('click', () => actions.set([task.id], false));
  const item = el('li', { className: 'today-item' }, ...parts, remove);
  item.dataset.id = task.id;
  if (done) item.dataset.done = 'true';
  return item;
}

/**
 * From yesterday: the unfinished tasks chosen on an earlier day, with Keep
 * all and Clear for the whole list.
 */
export function fromYesterday(
  tasks: readonly Task[],
  {
    actions,
    today,
    id,
  }: { actions: TodayRowActions; today: string; id: string },
): HTMLElement {
  const ids = tasks.map((task) => task.id);
  const title = el('h3', { id, textContent: 'From yesterday' });
  const keepAll = button('Keep all', () => actions.set(ids, true), {
    className: 'quiet small',
  });
  keepAll.setAttribute('aria-label', 'Keep all of them for today');
  const clear = button('Clear', () => actions.set(ids, false), {
    className: 'quiet small',
  });
  clear.setAttribute('aria-label', 'Remove all of them from Today');
  const list = el(
    'ul',
    { className: 'today-list' },
    ...tasks.map((task) => todayRow(task, { today }, actions)),
  );
  list.setAttribute('aria-labelledby', id);
  return el(
    'section',
    { className: 'today-yesterday' },
    el('div', { className: 'today-yesterday-head' }, title, keepAll, clear),
    list,
  );
}
