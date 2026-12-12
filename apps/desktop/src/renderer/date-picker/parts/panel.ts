import { el } from '../../dom.ts';
import { dayName, toTime } from '../../tasks/task-calendar.ts';
import { quickDays, readTyped, type Typed } from './days.ts';
import { createMonthGrid } from './month-grid.ts';

let panels = 0;

/** What the panel starts from and whom it tells. */
export interface DatePanelOptions {
  /** The dialog's name: the field's own name. */
  readonly label: string;
  /** The day set now, or `''` for none. */
  readonly value: string;
  /** Today as `YYYY-MM-DD`. */
  readonly today: string;
  /** Whether No date is offered. */
  readonly clearable: boolean;
  /** Text to start the words with: a key typed on the closed field. */
  readonly typed?: string;
  /** A day was picked, or `''` for No date. */
  pick(day: string): void;
  /** Escape, or Enter with nothing typed. */
  cancel(): void;
}

export interface DatePanel {
  readonly element: HTMLElement;
  /** Puts the focus in the words field. */
  focus(): void;
}

/** A weekday and date for a quick choice: "Fri", or "Mon 14 Dec". */
function hint(day: string, today: string): string {
  const date = new Date(toTime(day));
  const near = toTime(day) - toTime(today) < 7 * 86_400_000;
  return date.toLocaleDateString(undefined, {
    weekday: 'short',
    ...(near ? {} : { day: 'numeric', month: 'short' }),
    timeZone: 'UTC',
  });
}

/** What the line under the words says about them. */
function previewText(typed: Typed, text: string, clearable: boolean): string {
  switch (typed.kind) {
    case 'empty':
      return 'Or words like in 3 days, next month.';
    case 'day':
      return dayName(typed.day);
    case 'none':
      return clearable ? 'No date' : 'This needs a date.';
    case 'unknown': {
      const shown = text.length > 40 ? `${text.slice(0, 40)}…` : text;
      return `No day matches “${shown.trim()}”. Try fri, in 3 days or 14 dec.`;
    }
  }
}

/** Whether `event` is a printable key with no shortcut keys held. */
function isPrintable(event: KeyboardEvent): boolean {
  return (
    event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey
  );
}

/** Today, Tomorrow, Next week and (when it can be cleared) No date. */
function quickChoices(options: DatePanelOptions): HTMLElement {
  const { today, value } = options;
  const quick = el('div', { className: 'date-picker-quick' });
  const choices = [
    ...quickDays(today),
    ...(options.clearable ? [{ text: 'No date', day: '' }] : []),
  ];
  for (const choice of choices) {
    const item = el(
      'button',
      { type: 'button', className: 'menu-item date-picker-choice' },
      el('span', { textContent: choice.text }),
    );
    if (choice.day) {
      item.append(
        el('span', {
          className: 'date-picker-hint',
          textContent: hint(choice.day, today),
        }),
      );
      item.title = dayName(choice.day);
    }
    if (choice.day && choice.day === value) item.dataset.current = 'true';
    item.addEventListener('click', () => options.pick(choice.day));
    quick.append(item);
  }
  return quick;
}

/** The field that reads words, and the line that says what they mean. */
function wordsField(id: string) {
  const input = el('input', {
    type: 'text',
    className: 'field date-picker-input',
    placeholder: 'Type a date, like fri or 14 dec',
    maxLength: 100,
    autocomplete: 'off',
    spellcheck: false,
  });
  input.setAttribute('aria-label', 'Date in words');
  const preview = el('p', {
    id: `${id}-preview`,
    className: 'date-picker-preview',
  });
  preview.setAttribute('aria-live', 'polite');
  input.setAttribute('aria-describedby', preview.id);
  return { input, preview };
}

/**
 * The date picker's popover: a field that reads words ("fri", "in 3 days",
 * "14 dec"), what they mean, Today, Tomorrow, Next week and No date, and a
 * month grid moved with the arrow keys (docs/design.md, Date picker).
 */
export function createDatePanel(options: DatePanelOptions): DatePanel {
  const { today, clearable } = options;
  const id = `date-panel-${++panels}`;
  const { input, preview } = wordsField(id);
  const quick = quickChoices(options);
  const month = createMonthGrid({
    id,
    value: options.value,
    today,
    pick: options.pick,
  });
  const element = el(
    'div',
    { id, className: 'menu date-picker-panel' },
    input,
    preview,
    quick,
    ...month.elements,
  );
  element.setAttribute('role', 'dialog');
  element.setAttribute('aria-label', options.label);
  let typed: Typed = { kind: 'empty' };

  function read(): void {
    typed = readTyped(input.value, today);
    const wrong =
      typed.kind === 'unknown' || (typed.kind === 'none' && !clearable);
    // Marked invalid on Enter only, not under each letter typed.
    if (!wrong) input.removeAttribute('aria-invalid');
    preview.dataset.state = wrong ? 'error' : typed.kind;
    preview.textContent = previewText(typed, input.value, clearable);
    if (typed.kind === 'day') month.setCursor(typed.day, false);
  }

  function enterWords(): void {
    if (preview.dataset.state === 'error')
      input.setAttribute('aria-invalid', 'true');
    if (typed.kind === 'day') options.pick(typed.day);
    else if (typed.kind === 'none' && clearable) options.pick('');
    else if (typed.kind === 'empty') options.cancel();
  }

  /** Tab and Shift+Tab go round inside the panel; the grid is one stop. */
  function wrapTab(event: KeyboardEvent): void {
    const all = [input, ...quick.querySelectorAll('button'), ...month.stops()];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const last = all.length - 1;
    if (event.shiftKey ? at <= 0 : at === last || at === -1) {
      event.preventDefault();
      all[event.shiftKey ? last : 0]?.focus();
    }
  }

  function wordsKey(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      enterWords();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      month.focusCursor();
    }
  }

  element.addEventListener('keydown', (event) => {
    // Keys stay in the panel: a row's own keys (Delete, Alt+arrows) and
    // the view's would act on the task behind it.
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      options.cancel();
    } else if (event.key === 'Tab') wrapTab(event);
    else if (event.target === input) wordsKey(event);
    else if (event.target instanceof HTMLTableCellElement) {
      if (!month.key(event) && isPrintable(event)) {
        // Typing on a day goes on in the words field.
        event.preventDefault();
        input.value += event.key;
        input.focus();
        read();
      }
    }
  });
  // A press on the panel's own surface keeps the focus where it is, and
  // no press reaches a card or row behind it (which would open the task).
  element.addEventListener('mousedown', (event) => {
    const target = event.target as Element;
    if (!target.closest('input, button, td')) event.preventDefault();
  });
  element.addEventListener('click', (event) => event.stopPropagation());
  input.addEventListener('input', read);

  if (options.typed) input.value = options.typed;
  read();
  return {
    element,
    focus: () => {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    },
  };
}
