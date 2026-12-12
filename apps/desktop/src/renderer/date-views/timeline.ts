import type { TimelineZoom } from '@ariadne/contracts';
import { daysBetween } from '@ariadne/database';
import { el } from '../dom.ts';
import { prependIcon } from '../page-icons/icon-label.ts';
import { addDays, dayName, nudgedDate } from '../tasks/task-calendar.ts';
import {
  createVirtualList,
  markPosition,
  type VirtualList,
} from '../virtual-list/virtual-list.ts';
import { BarDrag } from './bar-drag.ts';
import {
  shortDay,
  spanWords,
  type DateLook,
  type DateViewHooks,
  type PlacedItem,
  timelineKey,
} from './dated-item.ts';
import type { ItemDrag } from './item-drag.ts';
import { barPlace, dayAt, scaleMarks, ZOOMS } from './timeline-scale.ts';

/*
 * Items as bars along days (#910): a row per item in the view's order,
 * its name on the left, its bar from its first day to its last. Drag a bar
 * to move it, or one of its ends to change its dates; on a row's name, Alt
 * and Left or Right moves it a day (Up and Down a week), and Alt+Shift
 * with Left or Right moves its end. Up and Down go row to row. A long list
 * draws only the rows in view.
 */

export interface TimelineModel {
  /** Items with dates, in the view's order. */
  items: readonly PlacedItem[];
  zoom: TimelineZoom;
  /** The first day shown, a Monday. */
  start: string;
  /** The day to bring into view when the days shown change. */
  anchor: string;
  look: DateLook;
}

export interface DateTimelineOptions {
  hooks: DateViewHooks;
  /** Undated items dragged onto the timeline land on the day they're dropped on. */
  drag: ItemDrag;
  /** A bar's drag ended: draw what waited for it. */
  ended(): void;
}

const hidden = <E extends HTMLElement>(element: E): E => {
  element.setAttribute('aria-hidden', 'true');
  return element;
};

/** Bars narrower than this, in pixels, show their title after them. */
const SHORT_BAR = 96;

export class DateTimeline {
  readonly element = el('div', { className: 'db-timeline' });
  #hooks: DateViewHooks;
  #drag: ItemDrag;
  #bars: BarDrag;
  #months = el('div', { className: 'db-tl-months' });
  #ticks = el('div', { className: 'db-tl-ticks' });
  #today = hidden(el('div', { className: 'db-tl-today' }));
  #canvas: HTMLElement;
  #list: VirtualList<PlacedItem>;
  #model: TimelineModel | undefined;
  /** What the drawn rows were drawn for; a change draws every row anew. */
  #frame = '';
  /** The days the timeline was last scrolled to its anchor for. */
  #scrolledFor = '';

  constructor(options: DateTimelineOptions) {
    this.#hooks = options.hooks;
    this.#drag = options.drag;
    this.#bars = new BarDrag({
      area: this.element,
      hooks: options.hooks,
      dayWidth: () => ZOOMS[this.#model?.zoom ?? 'week'].dayWidth,
      movable: () => this.#model?.look.movable === true,
      ended: options.ended,
    });
    const head = hidden(
      el(
        'div',
        { className: 'db-tl-head' },
        el('div', { className: 'db-tl-corner' }),
        el('div', { className: 'db-tl-scale' }, this.#months, this.#ticks),
      ),
    );
    const rows = el('ul', { className: 'db-tl-rows' });
    rows.setAttribute('aria-label', 'Timeline');
    this.#canvas = el(
      'div',
      { className: 'db-tl-canvas' },
      head,
      this.#today,
      rows,
    );
    this.element.append(this.#canvas);
    // Anywhere along the days takes a row without a date, even below the
    // last row or on a timeline with none yet.
    this.#drag.accept(this.element, (dragged, event) => {
      const model = this.#model;
      if (!model?.look.movable) return;
      const names = parseFloat(
        getComputedStyle(this.element).getPropertyValue('--tl-names'),
      );
      const x =
        event.clientX - this.#canvas.getBoundingClientRect().left - names;
      if (x < 0) return;
      this.#hooks.move(dragged.id, dayAt(model.start, x, model.zoom), false);
    });
    this.#list = createVirtualList<PlacedItem>({
      container: rows,
      key: (item) => item.id,
      render: (item, index) =>
        markPosition(
          this.#rowElement(item),
          index,
          this.#model?.items.length ?? 0,
        ),
      spacer: () => el('li'),
      // One line, its hairline included (database-dates.css).
      rowHeight: 36,
      stamp: (item) =>
        `${this.#frame}|${item.title}|${item.icon}|${item.start}|${item.end}`,
    });
  }

  /** A bar is being dragged: redraws wait. */
  get busy(): boolean {
    return this.#bars.busy;
  }

  draw(model: TimelineModel): void {
    this.#model = model;
    this.#frame = JSON.stringify([
      model.start,
      model.zoom,
      model.look.movable,
      model.look.today,
    ]);
    this.#drawScale(model);
    this.element.dataset.zoom = model.zoom;
    this.#list.update(model.items);
    // Rows kept as they were still need their bars where the dates say.
    for (const item of model.items) {
      const row = this.#list.row(item.id);
      if (row) this.#placeBar(row, item);
    }
    this.#scrollToAnchor(model);
  }

  /**
   * New days shown (another window, zoom or the first draw): scrolls so the
   * anchor stands a little in from the left rather than off to the right.
   */
  #scrollToAnchor(model: TimelineModel): void {
    const shown = `${model.start}|${model.zoom}|${model.anchor}`;
    if (shown === this.#scrolledFor || this.element.clientWidth === 0) return;
    this.#scrolledFor = shown;
    const { dayWidth, step } = ZOOMS[model.zoom];
    const lead = Math.round(step / 4);
    const days = daysBetween(model.start, model.anchor) - lead;
    this.element.scrollLeft = Math.max(0, days * dayWidth);
  }

  /** The name of the row with focus key `key`, drawn and scrolled into view. */
  reveal(key: string): HTMLElement | undefined {
    const id = key.startsWith('tl|') ? key.slice(3) : key;
    const row = this.#list.reveal(id);
    return row?.querySelector<HTMLElement>('.db-tl-name') ?? undefined;
  }

  dispose(): void {
    this.#list.dispose();
  }

  #drawScale(model: TimelineModel): void {
    const { dayWidth, days } = ZOOMS[model.zoom];
    const marks = scaleMarks(model.start, model.zoom);
    const place = (mark: (typeof marks.months)[number], sticky = false) => {
      const node = sticky
        ? el('span', { title: mark.long }, el('b', { textContent: mark.label }))
        : el('span', { textContent: mark.label, title: mark.long });
      node.style.left = `${mark.offset * dayWidth}px`;
      node.style.width = `${mark.length * dayWidth}px`;
      return node;
    };
    this.#months.replaceChildren(
      ...marks.months.map((mark) => place(mark, true)),
    );
    this.#ticks.replaceChildren(...marks.ticks.map((mark) => place(mark)));
    this.#ticks.hidden = marks.ticks.length === 0;
    // The names' column is narrower in a narrow window (database-dates.css).
    this.#canvas.style.width = `calc(var(--tl-names) + ${days * dayWidth}px)`;
    this.element.style.setProperty('--tl-day', `${dayWidth}px`);
    const today = model.look.today;
    const at = barPlace({ start: today, end: today }, model.start, model.zoom);
    this.#today.hidden = typeof at === 'string';
    if (typeof at !== 'string') {
      const x = (at.from + 0.5) * dayWidth;
      this.#today.style.left = `calc(var(--tl-names) + ${x}px)`;
    }
  }

  #rowElement(item: PlacedItem): HTMLLIElement {
    const look = this.#model?.look;
    const name = el('button', {
      type: 'button',
      className: 'db-tl-name',
      title: `${item.title} (${spanWords(item, shortDay)})`,
    });
    name.dataset.focusKey = timelineKey(item.id);
    name.append(
      el('span', { className: 'db-tl-title', textContent: item.title }),
      el('span', {
        className: 'visually-hidden',
        textContent: `, ${spanWords(item, dayName)}`,
      }),
    );
    prependIcon(name, item.icon);
    if (look) name.setAttribute('aria-describedby', look.hint);
    if (look?.movable) {
      name.setAttribute(
        'aria-keyshortcuts',
        'Alt+ArrowLeft Alt+ArrowRight Alt+Shift+ArrowLeft Alt+Shift+ArrowRight',
      );
    }
    name.addEventListener('click', () => this.#hooks.open(item.id));
    name.addEventListener('keydown', (event) => this.#nameKey(item.id, event));
    const track = el('div', { className: 'db-tl-track' });
    const row = el('li', { className: 'db-tl-row' }, name, track);
    row.dataset.id = item.id;
    this.#placeBar(row, item);
    return row;
  }

  /** Puts `item`'s bar on its row's track, or a mark where it lies. */
  #placeBar(row: HTMLElement, item: PlacedItem): void {
    const track = row.querySelector('.db-tl-track');
    const model = this.#model;
    if (!(track instanceof HTMLElement) || !model) return;
    const place = barPlace(item, model.start, model.zoom);
    if (place === 'before' || place === 'after') {
      const words =
        place === 'before'
          ? `‹ ${shortDay(item.end)}`
          : `${shortDay(item.start)} ›`;
      const mark = hidden(el('span', { className: 'db-tl-off' }, words));
      mark.dataset.side = place;
      track.replaceChildren(mark);
      return;
    }
    const { dayWidth } = ZOOMS[model.zoom];
    const bar = hidden(el('div', { className: 'db-tl-bar' }));
    bar.style.left = `${place.from * dayWidth}px`;
    bar.style.width = `${place.length * dayWidth}px`;
    if (place.cutStart) bar.dataset.cutStart = '';
    if (place.cutEnd) bar.dataset.cutEnd = '';
    if (place.length * dayWidth < SHORT_BAR) bar.dataset.short = '';
    bar.append(
      el('span', { className: 'db-tl-bar-title', textContent: item.title }),
    );
    if (model.look.movable) {
      if (!place.cutStart) bar.prepend(edge('start'));
      if (!place.cutEnd) bar.append(edge('end'));
    }
    bar.addEventListener('pointerdown', (event) =>
      this.#bars.press(item, bar, event),
    );
    track.replaceChildren(bar);
  }

  #nameKey(id: string, event: KeyboardEvent): void {
    // The row may have been kept from an older draw: read the item anew.
    const item = this.#model?.items.find((i) => i.id === id);
    if (!item || event.ctrlKey || event.metaKey) return;
    if (event.altKey && event.key.startsWith('Arrow')) {
      event.preventDefault();
      if (this.#model?.look.movable) this.#nudge(item, event);
      return;
    }
    const to = this.#goes(item, event);
    if (to !== undefined) {
      event.preventDefault();
      const next = this.#model?.items[to];
      if (next) this.reveal(timelineKey(next.id))?.focus();
      return;
    }
    if (this.#hooks.key(item.id, event)) event.preventDefault();
  }

  /** Alt and an arrow moves the item; with Shift, Left and Right move its end. */
  #nudge(item: PlacedItem, event: KeyboardEvent): void {
    if (!event.shiftKey) {
      const to = nudgedDate(item.start, event.key);
      if (to) this.#hooks.move(item.id, to, true);
      return;
    }
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step) this.#hooks.resize(item.id, 'end', addDays(item.end, step), true);
  }

  /** Where a key goes from `item`'s row: the next, the previous, the first or the last. */
  #goes(item: PlacedItem, event: KeyboardEvent): number | undefined {
    if (event.shiftKey || event.altKey) return undefined;
    const items = this.#model?.items ?? [];
    const at = items.indexOf(item);
    const to: Record<string, number> = {
      ArrowUp: at - 1,
      ArrowDown: at + 1,
      Home: 0,
      End: items.length - 1,
    };
    return to[event.key];
  }
}

function edge(which: 'start' | 'end'): HTMLElement {
  const handle = el('span', { className: 'db-tl-edge' });
  handle.dataset.edge = which;
  return handle;
}
