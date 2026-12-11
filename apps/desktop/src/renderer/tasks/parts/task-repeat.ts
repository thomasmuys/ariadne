import {
  MAX_REPEAT_DAYS,
  REPEAT_FROM,
  REPEAT_RULES,
  repeatText,
  withMonthDay,
  REPEAT_DAY_NAMES,
  REPEAT_DAYS,
  type RepeatFrom,
  type RepeatRule,
  type Task,
  type TaskRepeat,
  type RepeatDay,
} from '@ariadne/contracts';
import { el } from '../../dom.ts';
import { icon } from '../../icons.ts';
import { labelled } from '../../picker/choices.ts';
import { createPicker } from '../../picker/picker.ts';

/** What the Repeat menu offers; `none` stops a repeat. */
type RepeatChoice = RepeatRule | 'none';

const RULE_LABELS: Record<RepeatChoice, string> = {
  none: 'Doesn’t repeat',
  daily: 'Daily',
  weekdays: 'Every weekday',
  weekly: 'Weekly',
  monthly: 'Monthly',
  everyDays: 'Every few days',
};

const FROM_LABELS: Record<RepeatFrom, string> = {
  due: 'Due date',
  done: 'Day it’s done',
};

/** Days between copies when "Every few days" is first picked. */
const DEFAULT_GAP = 2;

/** The weekday of `day` (`YYYY-MM-DD`). */
function weekdayOf(day: string): RepeatDay {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const index = (new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay() + 6) % 7;
  return REPEAT_DAYS[index] ?? 'mon';
}

/**
 * The repeat a task gets when `rule` is picked in its Repeat menu, keeping
 * what it already had where that still fits. A new weekly repeat lands on
 * the due date's weekday, or today's without one.
 */
export function repeatFor(
  rule: RepeatChoice,
  task: Pick<Task, 'repeat' | 'dueDate'>,
  today: string,
): TaskRepeat | null {
  const from = task.repeat?.from ?? 'due';
  switch (rule) {
    case 'none':
      return null;
    case 'daily':
    case 'weekdays':
      return { rule, from };
    case 'monthly':
      return withMonthDay({ rule, from }, task.dueDate ?? today);
    case 'weekly':
      return {
        rule,
        days:
          task.repeat?.rule === 'weekly'
            ? task.repeat.days
            : [weekdayOf(task.dueDate ?? today)],
        from,
      };
    case 'everyDays':
      return {
        rule,
        days:
          task.repeat?.rule === 'everyDays' ? task.repeat.days : DEFAULT_GAP,
        from,
      };
  }
}

/** A weekly repeat's days with `day` turned on or off; never none. */
export function toggledDays(
  days: readonly RepeatDay[],
  day: RepeatDay,
): RepeatDay[] {
  const next = days.includes(day)
    ? days.filter((d) => d !== day)
    : [...days, day];
  return next.length === 0
    ? [...days]
    : REPEAT_DAYS.filter((d) => next.includes(d));
}

/**
 * A small repeat icon for a task in a list, on a card or in the table,
 * saying how it repeats in its tooltip and to screen readers; undefined
 * for a task that doesn't repeat.
 */
export function repeatMark(task: Task): HTMLElement | undefined {
  if (!task.repeat) return undefined;
  const words = `Repeats ${repeatText(task.repeat)}`;
  const mark = el('span', { className: 'task-repeat-mark', title: words });
  mark.append(
    icon('repeat'),
    el('span', { className: 'visually-hidden', textContent: words }),
  );
  return mark;
}

/**
 * Repeats sent but not answered yet, by task id. The field is drawn again
 * on every answer, so a change made after one answer and before the next
 * builds on these, not on the task the older answer brought.
 */
export type PendingRepeats = Map<string, TaskRepeat | null>;

interface RepeatFieldOptions {
  task: Task;
  today: () => string;
  pending: PendingRepeats;
  /** Sends the new repeat (null stops it), calling `done` once answered. */
  save(repeat: TaskRepeat | null, done: () => void): void;
}

/**
 * The repeat a Repeat field last sent, shared by its controls: a change
 * made before the host answers (and before the field is drawn again)
 * builds on the one before it, not on the task the field was drawn from.
 */
interface RepeatDraft {
  readonly task: Task;
  current(): TaskRepeat | null;
  send(next: TaskRepeat | null): void;
}

/**
 * The Repeat field of an open task: a menu of rules, then the days for a
 * weekly repeat, the gap for "every few days", and what to count from.
 */
export function createRepeatField({
  task,
  today,
  pending,
  save,
}: RepeatFieldOptions): HTMLElement {
  let current = pending.has(task.id)
    ? (pending.get(task.id) ?? null)
    : task.repeat;
  const draft: RepeatDraft = {
    task,
    current: () => current,
    send(next) {
      current = next;
      pending.set(task.id, next);
      save(next, () => {
        if (pending.get(task.id) === next) pending.delete(task.id);
      });
    },
  };
  const field = el('div', { className: 'task-repeat-field' });
  const name = el('span', { textContent: 'Repeat' });
  const rule = createPicker({
    className: 'task-repeat-rule',
    choices: labelled(['none', ...REPEAT_RULES] as const, RULE_LABELS),
    value: current?.rule ?? 'none',
  });
  rule.dataset.focusKey = 'detail:repeat';
  rule.setAttribute('aria-label', `${task.key} repeat`);
  rule.addEventListener('change', () =>
    draft.send(
      repeatFor(
        rule.value as RepeatChoice,
        { repeat: current, dueDate: task.dueDate },
        today(),
      ),
    ),
  );
  field.append(name, rule);
  const repeat = current;
  if (!repeat) return field;
  const details = el('div', { className: 'task-repeat-details' });
  if (repeat.rule === 'weekly') details.append(dayToggles(draft, repeat.days));
  if (repeat.rule === 'everyDays') details.append(gapInput(draft, repeat.days));
  details.append(fromPicker(draft, repeat.from));
  field.append(details);
  return field;
}

/** One toggle per weekday; the last day on stays on. */
function dayToggles(
  draft: RepeatDraft,
  shown: readonly RepeatDay[],
): HTMLElement {
  const group = el('div', { className: 'task-repeat-days' });
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', `${draft.task.key} repeats on`);
  for (const day of REPEAT_DAYS) {
    const toggle = el('button', {
      type: 'button',
      className: 'task-repeat-day',
      textContent: REPEAT_DAY_NAMES[day],
    });
    toggle.dataset.focusKey = `detail:repeat-${day}`;
    toggle.setAttribute('aria-pressed', String(shown.includes(day)));
    toggle.addEventListener('click', () => {
      const repeat = draft.current();
      if (repeat?.rule !== 'weekly') return;
      const days = toggledDays(repeat.days, day);
      if (days.length === repeat.days.length) {
        toggle.title = 'A weekly repeat needs at least one day.';
        return;
      }
      toggle.setAttribute('aria-pressed', String(days.includes(day)));
      draft.send({ ...repeat, days });
    });
    group.append(toggle);
  }
  return group;
}

/** "Every [n] days", saved on blur or Enter. */
function gapInput(draft: RepeatDraft, shown: number): HTMLElement {
  const label = el('label', { className: 'task-repeat-gap' });
  const input = el('input', {
    type: 'number',
    // Its class holds the view's redraws while someone types in it.
    className: 'field task-repeat-gap-input',
    min: '1',
    max: String(MAX_REPEAT_DAYS),
    step: '1',
    value: String(shown),
  });
  input.dataset.focusKey = 'detail:repeat-gap';
  input.setAttribute(
    'aria-label',
    `${draft.task.key} repeats every so many days`,
  );
  const commit = () => {
    const repeat = draft.current();
    if (repeat?.rule !== 'everyDays') return;
    const days = Number(input.value);
    const valid =
      !input.validity.badInput &&
      Number.isInteger(days) &&
      days >= 1 &&
      days <= MAX_REPEAT_DAYS;
    if (!valid) input.value = String(repeat.days);
    else if (days !== repeat.days) draft.send({ ...repeat, days });
  };
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) commit();
  });
  label.append('Every ', input, ' days');
  return label;
}

/** Whether the next due date counts from the due date or the day it's done. */
function fromPicker(draft: RepeatDraft, shown: RepeatFrom): HTMLElement {
  const label = el('label', { className: 'task-repeat-from' });
  const from = createPicker({
    className: 'field small',
    choices: labelled(REPEAT_FROM, FROM_LABELS),
    value: shown,
  });
  from.dataset.focusKey = 'detail:repeat-from';
  from.setAttribute(
    'aria-label',
    `${draft.task.key} counts the next date from`,
  );
  from.addEventListener('change', () => {
    const repeat = draft.current();
    if (repeat) draft.send({ ...repeat, from: from.value as RepeatFrom });
  });
  label.append('Count from', from);
  return label;
}
