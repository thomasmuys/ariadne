import { addDays } from '../tasks/task-calendar.ts';
import type { DateViewHooks, PlacedItem, SpanEdge } from './dated-item.ts';

/*
 * A timeline bar dragged with the pointer (#910): the whole bar, to move
 * its dates, or one end, to change that one. The bar follows by whole
 * days as it goes and nothing is stored until it is let go; a press that
 * never moved opens the item, and Escape drops the drag where it began.
 */

interface Pressed {
  item: PlacedItem;
  what: 'move' | SpanEdge;
  bar: HTMLElement;
  /** Where the press started, and the bar's width then. */
  x: number;
  width: number;
  days: number;
  moved: boolean;
  /** The bar's own width before the drag, put back when it ends. */
  widthStyle: string;
}

export class BarDrag {
  #pressed: Pressed | undefined;
  #hooks: DateViewHooks;
  #ended: () => void;
  #dayWidth: () => number;
  #movable: () => boolean;

  constructor(options: {
    /** Listens for the pointer's moves and lets go: the timeline. */
    area: HTMLElement;
    hooks: DateViewHooks;
    /** Pixels per day now. */
    dayWidth(): number;
    movable(): boolean;
    /** A drag ended: draw what waited for it. */
    ended(): void;
  }) {
    this.#hooks = options.hooks;
    this.#ended = options.ended;
    this.#dayWidth = options.dayWidth;
    this.#movable = options.movable;
    const { area } = options;
    area.addEventListener('pointermove', (event) => this.#move(event));
    area.addEventListener('pointerup', (event) => this.#release(event, false));
    area.addEventListener('pointercancel', (event) =>
      this.#release(event, true),
    );
  }

  /** Escape, wherever focus is, drops the drag where it began. */
  #escape = (event: KeyboardEvent): void => {
    const now = this.#pressed;
    if (event.key !== 'Escape' || !now) return;
    event.preventDefault();
    event.stopPropagation();
    this.#stop(now);
    this.#ended();
  };

  /** Ends the drag; the bar goes back where it was unless it is `kept`. */
  #stop(now: Pressed, kept = false): void {
    this.#pressed = undefined;
    document.removeEventListener('keydown', this.#escape, true);
    if (kept) return;
    delete now.bar.dataset.dragging;
    now.bar.style.translate = '';
    now.bar.style.width = now.widthStyle;
  }

  /** A bar is being dragged: redraws wait. */
  get busy(): boolean {
    return this.#pressed !== undefined;
  }

  /** Starts following a press on `bar`, by an end or the whole of it. */
  press(item: PlacedItem, bar: HTMLElement, event: PointerEvent): void {
    if (event.button !== 0) return;
    const target = event.target;
    const edge = target instanceof HTMLElement ? target.dataset.edge : '';
    this.#pressed = {
      item,
      what: edge === 'start' || edge === 'end' ? edge : 'move',
      bar,
      x: event.clientX,
      width: bar.getBoundingClientRect().width,
      days: 0,
      moved: false,
      widthStyle: bar.style.width,
    };
    bar.setPointerCapture(event.pointerId);
    document.addEventListener('keydown', this.#escape, true);
    event.preventDefault();
  }

  #move(event: PointerEvent): void {
    const now = this.#pressed;
    if (!now) return;
    const dx = event.clientX - now.x;
    if (Math.abs(dx) > 3) now.moved = true;
    const days = this.#movable() ? Math.round(dx / this.#dayWidth()) : 0;
    if (days === now.days) return;
    now.days = days;
    this.#preview(now);
  }

  /**
   * Shows the bar `days` along before anything is stored: moved whole, or
   * with one end moved, never shorter than a day.
   */
  #preview(now: Pressed): void {
    const dayWidth = this.#dayWidth();
    const { bar, what, width } = now;
    const longest = Math.round(width / dayWidth) - 1;
    const days = what === 'start' ? Math.min(now.days, longest) : now.days;
    bar.dataset.dragging = '';
    bar.style.translate = what === 'end' ? '' : `${days * dayWidth}px 0`;
    if (what === 'move') return;
    const grown =
      what === 'end' ? width + days * dayWidth : width - days * dayWidth;
    bar.style.width = `${Math.max(dayWidth, grown)}px`;
  }

  #release(event: PointerEvent, cancelled: boolean): void {
    const now = this.#pressed;
    if (!now) return;
    const stored = !cancelled && now.moved && now.days !== 0 && this.#movable();
    // A stored change keeps the bar where it was let go until it redraws.
    this.#stop(now, stored);
    if (now.bar.hasPointerCapture(event.pointerId)) {
      now.bar.releasePointerCapture(event.pointerId);
    }
    const { item, days, what } = now;
    const hooks = this.#hooks;
    if (!cancelled && !now.moved) hooks.open(item.id);
    else if (stored) {
      if (what === 'move') {
        hooks.move(item.id, addDays(item.start, days), false);
      } else hooks.resize(item.id, what, addDays(item[what], days), false);
    }
    this.#ended();
  }
}
