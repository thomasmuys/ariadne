import { showFieldProblem } from '../field-problem/field-problem.ts';
import { readClock } from './parts/read-clock.ts';

const TAG = 'ariadne-time-field';
/** How far Up and Down move the time, in minutes (Shift: an hour). */
const STEP = 15;
const PROBLEM = 'Type a time, such as 9:30 or 14:00.';

/** One formatter, as the reminder's times are shown ("09:30", "9:30 AM"). */
const CLOCK = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
});

/** `HH:MM` as the user's locale writes a time of day. */
export function clockText(time: string, clock = CLOCK): string {
  const [hours, minutes] = time.split(':').map(Number) as [number, number];
  const text = clock.format(new Date(2000, 0, 1, hours, minutes));
  // A locale whose times it can't read back ("오후 09:30", other digits)
  // gets HH:MM, so the field never shows a time its value misses.
  return readClock(text) === time ? text : time;
}

export interface TimeFieldOptions {
  /** Classes after `field time-field`, such as `small`. */
  readonly className?: string;
  /** The time set, `HH:MM`, or `''` for none. */
  readonly value?: string;
  /** Its accessible name, when no label names it. */
  readonly label?: string;
  readonly required?: boolean;
}

/**
 * The app's own time field (docs/design.md, Time field), in place of a
 * native `<input type="time">`: a text field that reads a time as it is
 * typed (`9`, `930`, `14:30`, `2pm`, `2:30 pm`) and writes it back the way
 * the locale shows times once the field is left. Up and Down move it by a
 * quarter of an hour, with Shift by an hour. To the code around it it reads
 * like a time input: `value` is `HH:MM`, or `''` while it holds no time,
 * and words that are no time make it invalid, so a form won't submit them.
 * Once left, or asked to report, an invalid field says why after itself
 * (`showFieldProblem`) until it is fixed.
 */
export class TimeField extends HTMLInputElement {
  /** A time field with `options` set; see the class. */
  static create(options: TimeFieldOptions = {}): TimeField {
    const field = new TimeField();
    field.type = 'text';
    field.className = `field time-field${options.className ? ` ${options.className}` : ''}`;
    field.autocomplete = 'off';
    field.spellcheck = false;
    field.placeholder = clockText('09:00');
    field.required = options.required ?? false;
    if (options.label) field.setAttribute('aria-label', options.label);
    field.value = options.value ?? '';
    field.addEventListener('input', () => field.check());
    field.addEventListener('change', () => {
      field.#tidy();
      field.#say();
    });
    field.addEventListener('keydown', (event) => field.#key(event));
    // A form's own check on submit says why after the field too, not in
    // the browser's bubble.
    field.addEventListener('invalid', (event) => {
      event.preventDefault();
      field.#say();
    });
    field.check();
    return field;
  }

  /** The time typed, `HH:MM`, or `''` for none or words that are no time. */
  override get value(): string {
    return readClock(super.value) ?? '';
  }

  /** Shows `HH:MM` as the locale writes it; anything else empties it. */
  override set value(value: string) {
    const time = readClock(value);
    super.value = time ? clockText(time) : '';
    this.check();
  }

  /**
   * Words that are no time, or none in a required field, make the field
   * invalid, saying what it takes;
   * otherwise any message set from outside is cleared. Words already shown
   * follow along, and go once the field is fixed.
   */
  check(): void {
    const text = super.value.trim();
    const wrong = text ? !readClock(text) : this.required;
    this.setCustomValidity(wrong ? PROBLEM : '');
    if (this.getAttribute('aria-invalid') === 'true') this.#say();
  }

  /** Says what is wrong after the field, in place of the browser's bubble. */
  override reportValidity(): boolean {
    const valid = this.checkValidity();
    this.#say();
    if (!valid) this.focus();
    return valid;
  }

  /** Shows what is wrong after the field, or takes it away once valid. */
  #say(): void {
    showFieldProblem(this, this.validity.valid ? '' : this.validationMessage);
  }

  /** Left with a time typed: write it back as the locale shows times. */
  #tidy(): void {
    const time = readClock(super.value);
    if (time) super.value = clockText(time);
  }

  #key(event: KeyboardEvent): void {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const [hours, minutes] = (this.value || '09:00').split(':').map(Number) as [
      number,
      number,
    ];
    const step = event.shiftKey ? 60 : STEP;
    // From 9:10, Up goes to 9:15 and Down to 9:00: whole steps.
    const from = hours * 60 + minutes;
    const to =
      event.key === 'ArrowUp'
        ? Math.floor(from / step) * step + step
        : Math.ceil(from / step) * step - step;
    const next = (to + 1440) % 1440;
    const pad = (n: number) => String(n).padStart(2, '0');
    super.value = clockText(`${pad(Math.floor(next / 60))}:${pad(next % 60)}`);
    this.check();
    this.dispatchEvent(new Event('input', { bubbles: true }));
    this.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

if (!customElements.get(TAG)) {
  customElements.define(TAG, TimeField, { extends: 'input' });
}

/** A time field with `options` set; see `TimeField`. */
export function createTimeField(options: TimeFieldOptions = {}): TimeField {
  return TimeField.create(options);
}
