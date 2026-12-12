import { localDay } from '@ariadne/contracts';
import { el } from '../dom.ts';
import { icon } from '../icons.ts';
import { removeAfterFade } from '../motion.ts';
import { placeMenu } from '../picker/place.ts';
import { isDay } from './parts/days.ts';
import { createDatePanel } from './parts/panel.ts';
import { shortDay } from './short-day.ts';

const TAG = 'ariadne-date-picker';

export interface DatePickerOptions {
  /** Classes for the button, after `picker date-picker`: `field`, `small`, a view's own. */
  readonly className?: string;
  /** The day set, `YYYY-MM-DD`, or `''` for none. */
  readonly value?: string;
  /**
   * What it sets ("T-1 due date"), when no label names it. Its accessible
   * name is the words it shows, then this, unless this already holds them;
   * its popover takes this.
   */
  readonly label?: string;
  /** What the button shows while no day is set. */
  readonly placeholder?: string;
  /** Whether the day can be taken off (No date, Delete). Default true. */
  readonly clearable?: boolean;
  /** Today as `YYYY-MM-DD`; the local day by default. */
  readonly today?: () => string;
  /** How the button shows a day; the locale's short date by default. */
  readonly format?: (day: string, today: string) => string;
  /**
   * The field stands for several items with different days (the bulk
   * bar): it shows no day, and every pick fires `change`, No date too.
   */
  readonly mixed?: boolean;
}

/**
 * The app's own date field (docs/design.md, Date picker), in place of a
 * native `<input type="date">`: a button that shows the day and opens a
 * popover where words ("fri", "in 3 days", "14 dec", "next month") are read
 * as Add a task reads them, with Today, Tomorrow, Next week, No date and a
 * month grid. It reads like a date input to the code around it: `value` is
 * `YYYY-MM-DD` or `''`, `disabled` works, and setting another day fires
 * `change`, and every pick, the same day too, fires `pick`. Its popover closing fires `close`, so a view that held a redraw
 * while it was open can draw then. Typing on the closed field opens it with
 * those letters, and Delete or Backspace takes the day off.
 */
export class DatePicker extends HTMLButtonElement {
  #value = '';
  #placeholder = '';
  #label: string | undefined;
  #clearable = true;
  #mixed = false;
  /** A draggable card or row it sits in, kept from dragging while open. */
  #dragging: HTMLElement | undefined;
  #today: () => string = () => localDay(new Date());
  #format: (day: string, today: string) => string = shortDay;
  #panel: HTMLElement | undefined;
  readonly #text = el('span', { className: 'picker-text' });
  /** Closes on a press outside the button, its labels and its popover. */
  readonly #pressOutside = (event: Event) => {
    const target = event.target;
    const inside = [this, ...this.labels, this.#panel].some(
      (node) => target instanceof Node && node?.contains(target),
    );
    if (!inside) this.close();
  };
  /** Closes when what holds the button scrolls, so it never floats away. */
  readonly #scrolled = (event: Event) => {
    const target = event.target;
    if (
      target === document ||
      (target instanceof Node && target.contains(this))
    )
      this.close();
  };
  readonly #resized = () => this.close();
  /** Focus that leaves for somewhere else in the window closes it. */
  readonly #focusOut = (event: FocusEvent) => {
    const to = event.relatedTarget;
    // A redrawn month drops the focused day (no new target), and switching
    // apps (the window losing focus) leaves it open.
    if (!(to instanceof Node) || !document.hasFocus()) return;
    if (this.contains(to) || this.#panel?.contains(to)) return;
    this.close();
  };

  static readonly observedAttributes = ['disabled'];

  /** A date picker with `options` set; see the class. */
  static create(options: DatePickerOptions = {}): DatePicker {
    const picker = new DatePicker();
    picker.type = 'button';
    picker.className = `picker date-picker${options.className ? ` ${options.className}` : ''}`;
    picker.setAttribute('aria-haspopup', 'dialog');
    picker.setAttribute('aria-expanded', 'false');
    picker.#label = options.label;
    picker.#placeholder = options.placeholder ?? 'No date';
    picker.#clearable = options.clearable ?? true;
    picker.#mixed = options.mixed ?? false;
    if (options.today) picker.#today = options.today;
    if (options.format) picker.#format = options.format;
    picker.append(picker.#text, icon('calendar'));
    picker.addEventListener('click', () => {
      if (picker.open) picker.close();
      else picker.#show();
    });
    picker.addEventListener('keydown', (event) => picker.#key(event));
    picker.addEventListener('focusout', picker.#focusOut);
    picker.value = options.value ?? '';
    picker.#draw();
    return picker;
  }

  /** The day set, `YYYY-MM-DD`, or `''`. */
  override get value(): string {
    return this.#value;
  }

  /** Sets the day; anything that isn't one sets none. Fires no `change`. */
  override set value(value: string) {
    const next = isDay(value) ? value : '';
    if (next === this.#value) return;
    this.#value = next;
    this.#draw();
  }

  /** What it sets, named after the words it shows; see `label` in the options. */
  get label(): string | undefined {
    return this.#label;
  }

  set label(label: string) {
    this.#label = label;
    this.#draw();
  }

  /** Whether the popover is open. */
  get open(): boolean {
    return this.#panel !== undefined;
  }

  /** Closes the popover, if open, without setting a day. */
  close(): void {
    const panel = this.#panel;
    if (!panel) return;
    this.#panel = undefined;
    // Closed by a scroll or a redraw with the focus inside: back to the
    // field, never the page.
    const hadFocus = panel.contains(document.activeElement);
    removeAfterFade(panel);
    if (hadFocus && this.isConnected) this.focus();
    this.#dragging?.setAttribute('draggable', 'true');
    this.#dragging = undefined;
    this.setAttribute('aria-expanded', 'false');
    this.removeAttribute('aria-controls');
    document.removeEventListener('pointerdown', this.#pressOutside, true);
    document.removeEventListener('scroll', this.#scrolled, true);
    window.removeEventListener('resize', this.#resized);
    this.dispatchEvent(new Event('close'));
  }

  // Turned off while open, the popover closes, as a select's menu does.
  attributeChangedCallback(): void {
    if (this.disabled) this.close();
  }

  // A redraw that takes the button out takes its popover with it.
  disconnectedCallback(): void {
    this.close();
  }

  #draw(): void {
    const text = this.#value
      ? this.#format(this.#value, this.#today())
      : this.#placeholder;
    this.#text.textContent = text;
    // Voice control finds a button by the words it shows (axe's
    // label-content-name-mismatch), so the name holds them.
    // Shown text with no words ("—") is no name to say.
    const label = this.#label;
    if (label !== undefined)
      this.setAttribute(
        'aria-label',
        !/[\p{L}\p{N}]/u.test(text) ||
          label.toLowerCase().includes(text.toLowerCase())
          ? label
          : `${text}, ${label}`,
      );
    this.dataset.empty = String(!this.#value);
  }

  /** The name the popover takes: what the button sets (`label`). */
  #name(): string {
    return this.#label ?? this.getAttribute('aria-label') ?? 'Choose a date';
  }

  /** Turned off for good (`disabled`) or for now (`aria-disabled`, busy). */
  get #off(): boolean {
    return this.disabled || this.getAttribute('aria-disabled') === 'true';
  }

  #show(typed?: string): void {
    if (this.#off || this.open) return;
    const panel = createDatePanel({
      label: this.#name(),
      value: this.#value,
      today: this.#today(),
      clearable: this.#clearable,
      ...(typed === undefined ? {} : { typed }),
      pick: (day) => this.#pick(day),
      cancel: () => {
        this.close();
        this.focus();
      },
    });
    const element = panel.element;
    element.popover = 'manual';
    element.addEventListener('focusout', this.#focusOut);
    this.#panel = element;
    // Beside the button, so it stays in the button's landmark and dialog,
    // but outside any label around it, whose clicks would reach the button.
    (this.closest('label') ?? this).after(element);
    element.showPopover();
    // A draggable card around it would start a drag instead of selecting
    // the words typed (tasks/parts/task-calendar-view.ts drags a button for this).
    const card = this.closest<HTMLElement>('[draggable="true"]');
    if (card) {
      card.setAttribute('draggable', 'false');
      this.#dragging = card;
    }
    this.setAttribute('aria-expanded', 'true');
    this.setAttribute('aria-controls', element.id);
    this.#place(element);
    panel.focus();
    document.addEventListener('pointerdown', this.#pressOutside, true);
    document.addEventListener('scroll', this.#scrolled, true);
    window.addEventListener('resize', this.#resized);
  }

  #place(panel: HTMLElement): void {
    const { left, top, maxHeight } = placeMenu(
      this.getBoundingClientRect(),
      { width: panel.offsetWidth, height: panel.scrollHeight },
      { width: innerWidth, height: innerHeight },
    );
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
    panel.style.maxHeight = `${maxHeight}px`;
  }

  /** Sets `day` (`''` for none), back on the button, and says so. */
  #pick(day: string): void {
    this.close();
    this.focus();
    // Said for every pick, the day already set too, so a form can move on.
    this.dispatchEvent(new Event('pick'));
    if (!day && !this.#clearable) return;
    if (day === this.#value && !this.#mixed) return;
    this.#value = day;
    this.#draw();
    this.dispatchEvent(new Event('change', { bubbles: true }));
  }

  #key(event: KeyboardEvent): void {
    if (this.#off || this.open) return;
    const printable =
      event.key.length === 1 &&
      event.key !== ' ' &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey;
    if (printable) {
      event.preventDefault();
      this.#show(event.key);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.#show();
    } else if (
      (event.key === 'Delete' || event.key === 'Backspace') &&
      this.#clearable &&
      this.#value &&
      !this.#mixed
    ) {
      event.preventDefault();
      event.stopPropagation();
      this.#pick('');
    }
  }
}

if (!customElements.get(TAG)) {
  customElements.define(TAG, DatePicker, { extends: 'button' });
}

/** A date picker with `options` set; see `DatePicker`. */
export function createDatePicker(options: DatePickerOptions = {}): DatePicker {
  return DatePicker.create(options);
}
