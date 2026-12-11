import { localDay, parseTime, type DateValue } from '@ariadne/contracts';
import { createDatePicker } from '../date-picker/date-picker.ts';
import { button, el } from '../dom.ts';

/*
 * The popover that edits a date property (#933): a start day, an end day
 * for a range, a time on each, all from the app's own date picker and
 * fields. Each change is stored at once.
 */

type End = 'start' | 'end';

const dayOf = (at: string) => at.slice(0, 10);
const timeOf = (at: string) => at.slice(11);
const withDay = (at: string, day: string) =>
  at.length > 10 ? `${day}T${timeOf(at)}` : day;

/** `value` with one end on another day; an end before the start moves along. */
export function setDay(
  value: DateValue | undefined,
  end: End,
  day: string,
): DateValue {
  if (!value) return { start: day };
  const next = { ...value, [end]: withDay(value[end] ?? value.start, day) };
  if (next.end !== undefined && next.end < next.start) {
    if (end === 'start') next.end = withDay(next.end, day);
    else next.start = withDay(next.start, day);
  }
  return next;
}

/** `value` with one end at another time; an end before the start moves along. */
export function setTime(value: DateValue, end: End, time: string): DateValue {
  const at = (x: string) => `${dayOf(x)}T${time}`;
  const next = { ...value, [end]: at(value[end] ?? value.start) };
  if (next.end !== undefined && next.end < next.start) {
    if (end === 'start') next.end = next.start;
    else next.start = next.end;
  }
  return next;
}

/** `value` as a range (ending where it starts) or a single date. */
export function withEnd(value: DateValue, on: boolean): DateValue {
  return on
    ? { ...value, end: value.end ?? value.start }
    : { start: value.start };
}

/** `value` with a time on each end (09:00 to begin with) or none. */
export function withTime(value: DateValue, on: boolean): DateValue {
  const change = (at: string) =>
    on ? (at.length > 10 ? at : `${at}T09:00`) : dayOf(at);
  return value.end === undefined
    ? { start: change(value.start) }
    : { start: change(value.start), end: change(value.end) };
}

/** A field for one end's time; Enter or leaving it saves a time it can read. */
function timeField(
  end: End,
  at: string,
  { problem, save }: { problem: HTMLElement; save(time: string): void },
): HTMLInputElement {
  const field = el('input', {
    className: 'field small date-editor-time',
    type: 'text',
    value: timeOf(at),
    placeholder: '14:30',
  });
  field.setAttribute('aria-label', `${end === 'start' ? 'Start' : 'End'} time`);
  const read = () => {
    if (field.value === timeOf(at)) return;
    const time = parseTime(field.value);
    if (!time) {
      problem.textContent = 'Give a time like 14:30 or 2pm.';
      return;
    }
    problem.textContent = '';
    save(time);
  };
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      read();
    }
  });
  field.addEventListener('blur', read);
  return field;
}

export interface DateEditorOptions {
  /** The property's name, for the fields' names. */
  name: string;
  value: DateValue | undefined;
  pick(value: DateValue | null): void;
}

export interface DateEditor {
  readonly element: HTMLElement;
  focus(): void;
}

export function createDateEditor({
  name,
  value: first,
  pick,
}: DateEditorOptions): DateEditor {
  let value = first;
  const element = el('div', { className: 'date-editor' });
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', name);
  const problem = el('p', { className: 'property-problem' });
  problem.setAttribute('role', 'alert');

  function store(next: DateValue | null): void {
    value = next ?? undefined;
    pick(next);
    // After the focus has moved: a time field saves on blur, and drawing
    // then would take away the control being clicked (lessons, focus).
    setTimeout(draw);
  }

  function line(end: End): HTMLElement {
    const at = value?.[end] ?? '';
    const picker = createDatePicker({
      className: 'field small',
      value: dayOf(at),
      label: `${name}, ${end === 'start' ? 'start' : 'end'} day`,
      placeholder: 'Pick a day',
      clearable: end === 'end',
      today: () => localDay(),
    });
    picker.addEventListener('change', () => {
      if (!picker.value) {
        if (end === 'end' && value) store(withEnd(value, false));
        return;
      }
      store(setDay(value, end, picker.value));
    });
    const row = el(
      'div',
      { className: 'date-editor-line' },
      el('span', {
        className: 'date-editor-label',
        textContent: end === 'start' ? 'Start' : 'End',
      }),
      picker,
    );
    if (at.length > 10 && value) {
      const current = value;
      row.append(
        timeField(end, at, {
          problem,
          save: (time) => store(setTime(current, end, time)),
        }),
      );
    }
    return row;
  }

  function toggle(
    text: string,
    on: boolean,
    change: (on: boolean) => void,
  ): HTMLButtonElement {
    const toggle = button(text, () => change(!on), {
      className: 'quiet small date-editor-toggle',
    });
    toggle.setAttribute('aria-pressed', String(on));
    return toggle;
  }

  function draw(): void {
    const focused = element.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset.part
      : undefined;
    const lines = [line('start')];
    if (value?.end !== undefined) lines.push(line('end'));
    const actions = el('div', { className: 'date-editor-actions' });
    if (value) {
      const current = value;
      actions.append(
        toggle('End date', current.end !== undefined, (on) =>
          store(withEnd(current, on)),
        ),
        toggle('Include time', current.start.length > 10, (on) =>
          store(withTime(current, on)),
        ),
        button('Clear', () => store(null), { className: 'quiet small' }),
      );
    }
    element.replaceChildren(...lines, actions, problem);
    element
      .querySelectorAll<HTMLElement>('button, input')
      .forEach((control, index) => {
        control.dataset.part = String(index);
      });
    if (focused) {
      element.querySelector<HTMLElement>(`[data-part="${focused}"]`)?.focus();
    }
  }

  draw();
  return {
    element,
    focus: () => element.querySelector<HTMLElement>('button, input')?.focus(),
  };
}
