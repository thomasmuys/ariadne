import type {
  DatabaseViewSettings,
  DateValue,
  Property,
  PropertyValue,
} from '@ariadne/contracts';
import { canReschedule, today } from '@ariadne/database';
import { DateCalendar } from '../../date-views/calendar.ts';
import {
  isPlaced,
  type DatedItem,
  type DateLook,
  type DateViewHooks,
} from '../../date-views/dated-item.ts';
import { ItemDrag } from '../../date-views/item-drag.ts';
import { DateTimeline } from '../../date-views/timeline.ts';
import { windowStart } from '../../date-views/timeline-scale.ts';
import {
  createUndatedList,
  type UndatedList,
} from '../../date-views/undated-list.ts';
import { button, el, uniqueId } from '../../dom.ts';
import type { Shell } from '../../shell.ts';
import { addDays } from '../../tasks/task-calendar.ts';
import { didAction } from '../../tips/actions.ts';
import { CardMenu, type CardMenuChoice } from '../cards/card-menu.ts';
import type { CardsInput } from '../cards/database-cards.ts';
import { trashRow } from '../table/row-actions.ts';
import type { TablePeek } from '../table/table-peek.ts';
import {
  changedDate,
  datedItems,
  dateProperty,
  type DateChange,
} from './date-items.ts';
import { createDatesHead, type DatesHead } from './dates-head.ts';
import {
  itemKey,
  shownTitle,
  showsDay,
  turned,
  type DatesLayout,
  type ShownDays,
} from './shown-days.ts';

/*
 * A database's rows by a date (#910): on a month or week calendar, or as
 * bars along a timeline zoomed to days, weeks or months, with the rows
 * that have no date in a list beside. Rows move by dragging, with Alt and
 * an arrow key or from Ctrl+K; every move says what it did, with Undo.
 * Nothing redraws under a drag or an open menu.
 */

/** Where the keyboard can go and still count as on the dates. */
const BESIDE = '.property-popover, .menu-floating, #palette, #notice';

const HINTS: Record<DatesLayout, string> = {
  calendar:
    'Drag a row to another day, or press Alt and an arrow key to move it by a day or a week. Space shows it beside the view.',
  timeline:
    'Drag a bar to move it, or its ends to change its dates. Alt with Left or Right moves a row by a day, and Alt+Shift moves its end. Space shows it beside the view.',
};

export interface DatabaseDatesOptions {
  shell: Shell;
  peek: TablePeek;
  /** Stores a value for a row, keeping it in sight under the filters. */
  store(row: string, property: Property, value: PropertyValue | null): void;
  /** Adds a row holding `values`. */
  add(values: readonly [Property, PropertyValue][]): void;
  changeView(
    change: (settings: DatabaseViewSettings) => DatabaseViewSettings,
  ): void;
  /** Escape on a row: the keyboard leaves the view. */
  leave(): void;
  /** Something waited for a drag or menu: draw again. */
  redraw(): void;
  /** Lets go of the window and the lists once it aborts (the table gone). */
  signal: AbortSignal;
}

export class DatabaseDates {
  readonly element = el('div', { className: 'db-dates' });
  #options: DatabaseDatesOptions;
  #hint = el('p', {
    className: 'visually-hidden',
    id: uniqueId('db-dates-hint'),
  });
  /** Says what the view turned to. */
  #status = el('p', { className: 'visually-hidden', role: 'status' });
  #empty = el('div', { className: 'db-cards-empty' });
  #drag: ItemDrag;
  #menu: CardMenu;
  #head: DatesHead;
  #calendar: DateCalendar;
  #timeline: DateTimeline;
  #undated: UndatedList;
  #body = el('div', { className: 'calendar-body db-dates-body' });
  #input: (CardsInput & { layout: DatesLayout }) | undefined;
  #property: Property | undefined;
  #items: DatedItem[] = [];
  /** The day shown: in the month or week, a quarter into the timeline. */
  #anchor = today();
  /** The row or button the keyboard was last on, to find after a redraw. */
  #at: string | undefined;
  /** A row the keyboard moved: focus follows it once it is drawn. */
  #follow: string | undefined;

  constructor(options: DatabaseDatesOptions) {
    this.#options = options;
    const redraw = () => options.redraw();
    this.#drag = new ItemDrag(this.element, redraw);
    const { signal } = options;
    signal.addEventListener('abort', this.#drag.follow());
    this.#menu = new CardMenu(redraw);
    const hooks = this.#hooks();
    this.#calendar = new DateCalendar({
      idPrefix: 'db-calendar',
      hooks,
      drag: this.#drag,
      showWeek: (day, focus) => this.#showWeek(day, focus),
      add: (day) => this.#addOn(day),
    });
    this.#timeline = new DateTimeline({
      hooks,
      drag: this.#drag,
      ended: redraw,
    });
    this.#undated = createUndatedList({
      id: uniqueId('db-undated-title'),
      allDated: 'Every row shown has a date.',
      hooks,
      drag: this.#drag,
    });
    this.#head = createDatesHead({
      go: (delta) => this.go(delta),
      setRange: (range) => this.#set({ calendarRange: range }),
      setZoom: (zoom) => this.#set({ timelineZoom: zoom }),
    });
    this.#body.append(
      this.#calendar.element,
      this.#timeline.element,
      this.#undated.element,
    );
    this.element.append(
      this.#hint,
      this.#status,
      ...this.#head.elements,
      this.#empty,
      this.#body,
      this.#menu.element,
    );
    document.addEventListener('focusin', (event) => this.#focusIn(event), {
      signal,
    });
    signal.addEventListener('abort', () => {
      this.#timeline.dispose();
      this.#undated.dispose();
    });
  }

  /** A drag or menu is under way: redraws wait for it. */
  get busy(): boolean {
    return (
      this.#drag.dragged !== undefined ||
      this.#timeline.busy ||
      this.#menu.isOpen
    );
  }

  /** The row the keyboard is on, if it is on one. */
  get focused(): DatedItem | undefined {
    const at = this.#at;
    if (!at || !/^(cal|tl|nd)\|/.test(at)) return undefined;
    const id = at.slice(at.lastIndexOf('|') + 1);
    return this.#items.find((item) => item.id === id);
  }

  /** Whether rows can move in time: a date property, the host there. */
  get movable(): boolean {
    const property = this.#property;
    return (
      this.#input?.connected === true &&
      property !== undefined &&
      canReschedule(property.type)
    );
  }

  /** The layout shown, while the view is a calendar or timeline. */
  get layout(): DatesLayout | undefined {
    return this.#input?.layout;
  }

  /** Draws the rows on the view's calendar or timeline. */
  draw(given: CardsInput): void {
    const { layout } = given.settings;
    if (layout !== 'calendar' && layout !== 'timeline') return;
    const input = { ...given, layout };
    this.#input = input;
    this.#property = dateProperty(input.settings, input.properties);
    this.#hint.textContent = HINTS[layout];
    const property = this.#property;
    const ready = input.loaded && property !== undefined;
    this.#drawEmpty(input, property);
    this.#body.hidden = !ready;
    if (!ready) {
      this.#items = [];
      this.#head.hide();
      return;
    }
    const hadFocus = this.element.contains(document.activeElement);
    this.#items = datedItems(
      input.rows,
      property,
      (id) => input.page(id)?.icon ?? '',
    );
    const look: DateLook = {
      movable: this.movable,
      today: today(),
      hint: this.#hint.id,
    };
    this.#head.render({
      layout,
      anchor: this.#anchor,
      settings: input.settings,
    });
    if (layout === 'calendar') this.#drawCalendar(input.settings, look);
    else this.#drawTimeline(input.settings, look);
    this.#undated.draw(
      this.#items.filter((item) => !isPlaced(item)),
      look,
    );
    if (hadFocus && !this.element.contains(document.activeElement)) {
      this.#refocus();
    }
    if (this.#follow && this.#reveal(this.#follow)) {
      this.#at = this.#follow;
      this.#follow = undefined;
      this.#refocus();
    }
  }

  /** Another database shows: it opens on today. */
  show(): void {
    this.#anchor = today();
    this.#at = undefined;
    this.#follow = undefined;
  }

  /** Takes the dates away: another layout shows, or no database. */
  hide(): void {
    this.#menu.close();
    this.#input = undefined;
  }

  close(): void {
    this.#menu.close();
  }

  /** Puts the keyboard on row `id`, or the first row shown. */
  focus(id?: string): void {
    const item = id
      ? this.#items.find((i) => i.id === id)
      : (this.#items.find(isPlaced) ?? this.#items[0]);
    const shown = this.#shown();
    const key = item && shown && itemKey(shown, item);
    if (key) this.#reveal(key)?.focus();
  }

  /** Shows the next (1) or previous (-1) month, week or stretch, or today (0). */
  go(delta: number): void {
    const shown = this.#shown();
    if (!shown) return;
    this.#anchor = turned(shown, delta, today());
    this.#options.redraw();
    this.#status.textContent = shownTitle({ ...shown, anchor: this.#anchor });
  }

  /** Moves the focused row `days` later (or earlier), whole. */
  moveFocused(days: number): void {
    const item = this.focused;
    if (item?.start)
      this.#change(
        item.id,
        { kind: 'move', day: addDays(item.start, days) },
        true,
      );
  }

  /** Moves one end of the focused row's dates by `days`. */
  resizeFocused(edge: 'start' | 'end', days: number): void {
    const item = this.focused;
    const day = item?.[edge];
    if (item && day)
      this.#change(
        item.id,
        { kind: 'resize', edge, day: addDays(day, days) },
        true,
      );
  }

  /** Takes the focused row's date off. */
  clearFocused(): void {
    const item = this.focused;
    if (item) this.#change(item.id, { kind: 'clear' }, true);
  }

  /** Adds a row on the day the keyboard is on, or the day shown. */
  addOnDay(): void {
    this.#addOn(this.focused?.start ?? this.#anchor);
  }

  /** Opens the focused row's menu. */
  openMenu(): void {
    const item = this.focused;
    const key = this.#at;
    const opener = key ? this.#reveal(key) : undefined;
    if (item && opener) this.#openMenu(item, opener);
  }

  /** Moves the focused row to the trash, with Undo. */
  removeFocused(): void {
    const item = this.focused;
    if (item && this.#input?.connected) this.#remove(item.id);
  }

  #addOn(day: string): void {
    const property = this.#property;
    if (property && this.movable)
      this.#options.add([[property, { start: day }]]);
  }

  #focusIn(event: FocusEvent): void {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const key = target.dataset.focusKey;
    if (this.element.contains(target)) this.#at = key ?? this.#at;
    else if (!target.closest(BESIDE)) this.#at = undefined;
    if (key !== this.#follow) this.#follow = undefined;
  }

  /** The days shown now, while a calendar or timeline shows. */
  #shown(): ShownDays | undefined {
    const input = this.#input;
    if (!input) return undefined;
    return {
      layout: input.layout,
      anchor: this.#anchor,
      settings: input.settings,
    };
  }

  #drawCalendar(settings: DatabaseViewSettings, look: DateLook): void {
    this.#calendar.element.hidden = false;
    this.#timeline.element.hidden = true;
    this.#calendar.draw({
      items: this.#items,
      range: settings.calendarRange,
      anchor: this.#anchor,
      look,
    });
  }

  #drawTimeline(settings: DatabaseViewSettings, look: DateLook): void {
    this.#calendar.element.hidden = true;
    this.#timeline.element.hidden = false;
    this.#timeline.draw({
      items: this.#items.filter(isPlaced),
      zoom: settings.timelineZoom,
      start: windowStart(this.#anchor, settings.timelineZoom),
      anchor: this.#anchor,
      look,
    });
  }

  #drawEmpty(input: CardsInput, property: Property | undefined): void {
    const words = !input.loaded
      ? 'Loading rows…'
      : !property
        ? 'Add a Date property to place rows by their dates.'
        : input.rows.length === 0
          ? input.narrowed
            ? 'No rows match the filters or search.'
            : 'No rows yet.'
          : '';
    this.#empty.hidden = words === '';
    this.#empty.replaceChildren(words);
    if (words === 'No rows yet.' && this.movable) {
      this.#empty.append(
        button('New row', () => this.addOnDay(), { className: 'small' }),
      );
    }
  }

  #reveal(key: string): HTMLElement | undefined {
    if (key.startsWith('nd|')) return this.#undated.reveal(key);
    if (key.startsWith('tl|')) return this.#timeline.reveal(key);
    if (key.startsWith('cal')) return this.#calendar.reveal(key);
    for (const found of this.element.querySelectorAll<HTMLElement>(
      '[data-focus-key]',
    )) {
      if (found.dataset.focusKey === key) return found;
    }
    return undefined;
  }

  #refocus(): void {
    const key = this.#at;
    if (key) this.#reveal(key)?.focus();
  }

  #set(
    change: Partial<
      Pick<DatabaseViewSettings, 'calendarRange' | 'timelineZoom'>
    >,
  ): void {
    this.#options.changeView((s) => ({ ...s, ...change }));
  }

  #showWeek(day: string, focus: string | undefined): void {
    this.#anchor = day;
    this.#follow = focus;
    this.#set({ calendarRange: 'week' });
  }

  #hooks(): DateViewHooks {
    return {
      open: (id) => this.#options.peek.open(id),
      key: (id, event) => this.#key(id, event),
      move: (id, day, byKey) => this.#change(id, { kind: 'move', day }, byKey),
      resize: (id, edge, day, byKey) =>
        this.#change(id, { kind: 'resize', edge, day }, byKey),
      clear: (id) => this.#change(id, { kind: 'clear' }, false),
    };
  }

  #key(id: string, event: KeyboardEvent): boolean {
    this.#options.peek.follow(id);
    const connected = this.#input?.connected === true;
    switch (event.key) {
      case ' ':
        this.#options.peek.show(id);
        return true;
      case 'F10':
      case 'ContextMenu':
        if (event.key === 'F10' && !event.shiftKey) return false;
        this.openMenu();
        return true;
      case 'Delete':
        // Offline the key does nothing here, as in the table.
        if (connected) this.#remove(id);
        return connected;
      case 'Escape':
        this.#options.leave();
        return true;
      default:
        return false;
    }
  }

  /** Stores `change` on row `id`, follows it with the keyboard and says so, with Undo. */
  #change(id: string, change: DateChange, byKey: boolean): void {
    const row = this.#input?.rows.find((r) => r.id === id);
    const property = this.#property;
    const changed = row && property && changedDate(row, property, change);
    if (!row || !property || !changed || !this.movable) return;
    const { store, shell } = this.#options;
    const before = row.values[property.id] ?? null;
    store(id, property, changed.value);
    this.#moved(id, changed.value, byKey);
    shell.showNotice(changed.words, {
      label: 'Undo',
      name: `Undo changing the date of ${row.title || 'Untitled'}`,
      run: () => store(id, property, before),
    });
  }

  /**
   * Row `id` has `value` now: a row moved past the days shown takes the
   * view along, and the keyboard follows a row it moved.
   */
  #moved(id: string, value: DateValue | null, byKey: boolean): void {
    didAction(byKey ? 'database-date-moved-by-key' : 'database-date-dragged');
    const start = value ? value.start.slice(0, 10) : null;
    const end = value ? (value.end ?? value.start).slice(0, 10) : null;
    const shown = this.#shown();
    if (!shown) return;
    if (start && !showsDay(shown, start)) this.#anchor = start;
    if (!byKey) return;
    this.#follow = itemKey(
      { ...shown, anchor: this.#anchor },
      { id, start, end },
    );
    this.#at = this.#follow;
  }

  #remove(id: string): void {
    const { shell, peek } = this.#options;
    this.#at = this.#neighbour(id) ?? this.#at;
    if (peek.rowId === id) peek.close();
    shell.run(trashRow(shell, id));
  }

  /**
   * The focus key of the item after `id`'s, or before it at the end, for
   * focus to land on once `id` is gone.
   */
  #neighbour(id: string): string | undefined {
    const keys = [
      ...this.element.querySelectorAll<HTMLElement>(
        '.db-date-open[data-focus-key], .db-tl-name[data-focus-key]',
      ),
    ]
      .filter((node) => !node.closest('[hidden]'))
      .map((node) => node.dataset.focusKey ?? '');
    const mine = (key: string) => key.endsWith(`|${id}`);
    const at = keys.findIndex(mine);
    if (at < 0) return undefined;
    return (
      keys.slice(at + 1).find((key) => !mine(key)) ??
      keys.slice(0, at).findLast((key) => !mine(key))
    );
  }

  #openMenu(item: DatedItem, opener: HTMLElement): void {
    const { peek } = this.#options;
    const choices: CardMenuChoice[] = [
      { label: 'Open as page', run: () => peek.open(item.id) },
      { label: 'Open beside the view', run: () => peek.show(item.id) },
    ];
    if (this.movable && item.start !== null) {
      choices.push({
        label: 'Remove the date',
        run: () => this.#change(item.id, { kind: 'clear' }, true),
      });
    }
    if (this.#input?.connected) {
      choices.push({
        label: 'Delete',
        separator: true,
        run: () => this.#remove(item.id),
      });
    }
    this.#menu.open(opener, `${item.title}: actions`, choices);
  }
}
