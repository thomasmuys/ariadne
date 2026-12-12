import type {
  DatabaseLayout,
  DatabaseViewSettings,
  Page,
  Property,
  PropertyValue,
} from '@ariadne/contracts';
import { canMoveBetween } from '@ariadne/database';
import { button, el, uniqueId } from '../../dom.ts';
import type { Shell } from '../../shell.ts';
import { didAction } from '../../tips/actions.ts';
import { trashRow } from '../table/row-actions.ts';
import type { TablePeek } from '../table/table-peek.ts';
import { shownProperties } from '../views/view-columns.ts';
import { createBoardLayout } from './board-layout.ts';
import {
  cardKey,
  type CardHooks,
  type CardLook,
  type CardRef,
} from './card.ts';
import { CardDrag, type Dragged, type DropTarget } from './card-drag.ts';
import {
  cardGroups,
  columnsOf,
  ONE_LANE,
  withFolded,
  type CardGroup,
  type CardGroups,
} from './card-groups.ts';
import { cardTowards, wayOf, type Way } from './card-keys.ts';
import { CardMenu, type CardMenuChoice } from './card-menu.ts';
import {
  accepts,
  changesFor,
  groupAt,
  groupMoved,
  nudged,
  placeOf,
  targetName,
  valuesFor,
} from './card-moves.ts';
import { Covers } from './covers.ts';
import { createGalleryLayout } from './gallery-layout.ts';
import type { GroupHeadHooks } from './group-head.ts';
import {
  headKey,
  type CardLayout,
  type LayoutHooks,
  type ShownRows,
} from './layout.ts';
import { createListLayout } from './list-layout.ts';

/*
 * A database's rows as cards (#909): a board, a list or a gallery, chosen
 * in the view's Display menu. Cards open, peek and move between groups by
 * dragging, from their menu, with Alt and an arrow key or from Ctrl+K;
 * every move says what it did, with Undo. Groups fold and reorder, and
 * their + adds a row there. Nothing redraws under a drag or an open menu.
 */

/** What the cards show, from the view and the rows. */
export interface CardsInput extends ShownRows {
  settings: DatabaseViewSettings;
  /** Every property of the database. */
  properties: readonly Property[];
  page(id: string): Page | undefined;
}

type CardsLayout = Exclude<DatabaseLayout, 'table' | 'calendar' | 'timeline'>;

/** Where the keyboard can go and still count as on the cards. */
const BESIDE = '.property-popover, .menu-floating, #palette, #notice';

export interface DatabaseCardsOptions {
  shell: Shell;
  peek: TablePeek;
  /** Stores a value for a row, keeping it in sight under the filters. */
  store(row: string, property: Property, value: PropertyValue | null): void;
  /** Adds a row holding `values`. */
  add(values: readonly [Property, PropertyValue][]): void;
  changeView(
    change: (settings: DatabaseViewSettings) => DatabaseViewSettings,
  ): void;
  /** Escape on a card: the keyboard leaves the cards. */
  leave(): void;
  /** Something waited for a drag or menu: draw again. */
  redraw(): void;
  /** Stops listening outside the cards once it aborts (their table gone). */
  signal: AbortSignal;
}

const HINTS: Record<CardsLayout, string> = {
  board:
    'Drag cards to move them, or press Alt and an arrow key. Space shows a card beside the view.',
  list: 'Drag rows to another group, or press Alt with Up or Down. Space shows a row beside the view.',
  gallery: 'Enter opens a card. Space shows it beside the view.',
};

const LAYOUTS = {
  board: createBoardLayout,
  list: createListLayout,
  gallery: createGalleryLayout,
};

export class DatabaseCards {
  readonly element = el('div', { className: 'db-cards' });
  #options: DatabaseCardsOptions;
  #hint = el('p', {
    className: 'db-cards-hint visually-hidden',
    id: uniqueId('db-cards-hint'),
  });
  #empty = el('div', { className: 'db-cards-empty' });
  #layout: { kind: CardsLayout; view: CardLayout } | undefined;
  #input: (CardsInput & { layout: CardsLayout }) | undefined;
  #groups: CardGroups | undefined;
  #drag: CardDrag;
  #menu: CardMenu;
  #covers: Covers;
  /** The card or head the keyboard was last on, to find after a redraw. */
  #at: string | undefined;
  /** A card the keyboard moved: focus follows it once it is drawn. */
  #follow: string | undefined;
  /** The look the cards were last drawn with, and its version. */
  #look = '';
  #lookVersion = 0;

  constructor(options: DatabaseCardsOptions) {
    this.#options = options;
    const { signal } = options;
    this.#drag = new CardDrag(() => options.redraw(), signal);
    signal.addEventListener('abort', () => this.hide());
    this.#menu = new CardMenu(() => options.redraw());
    this.#covers = new Covers({
      api: options.shell.api,
      changed: () => options.redraw(),
    });
    this.element.append(this.#hint, this.#empty, this.#menu.element);
    // The card or head the keyboard is on, kept while the palette, a
    // menu or a notice has it, so their commands act on it.
    document.addEventListener(
      'focusin',
      (event) => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        const key = target.dataset.focusKey;
        if (this.element.contains(target)) this.#at = key ?? this.#at;
        else if (!target.closest(BESIDE)) this.#at = undefined;
        if (key !== this.#follow) this.#follow = undefined;
      },
      { signal },
    );
  }

  /** A drag or menu is under way: redraws wait for it. */
  get busy(): boolean {
    return this.#drag.dragged !== undefined || this.#menu.isOpen;
  }

  /** The card the keyboard is on, if it is on one. */
  get focused(): CardRef | undefined {
    const at = this.#at;
    if (!at || at.startsWith('head|') || !this.#layout) return undefined;
    const [lane = '', group = '', row = ''] = at.split('|');
    return { lane, group, row };
  }

  /** The group the keyboard is in, on a card or a head. */
  get focusedGroup(): { group: CardGroup; lane: string } | undefined {
    const at = this.#at;
    return this.#groups && at && this.#layout
      ? groupAt(this.#groups, at)
      : undefined;
  }

  /** Whether the view groups its cards, so they can move between groups. */
  get grouped(): boolean {
    const by = this.#groups?.by;
    return by !== undefined && canMoveBetween(by.type);
  }

  /** Draws the rows as the view's board, list or gallery. */
  draw(shown: CardsInput): void {
    const kind = shown.settings.layout;
    if (kind === 'table' || kind === 'calendar' || kind === 'timeline') return;
    const input = { ...shown, layout: kind };
    this.#input = input;
    const groups = cardGroups(input.settings, input.properties, input.rows);
    this.#groups = groups;
    const layout = this.#layoutFor(kind);
    this.#hint.textContent = HINTS[kind];
    this.#drawEmpty(input);
    // Until the rows come, the empty state says so on its own.
    layout.element.hidden = !input.loaded;
    if (!input.loaded) return;
    const hadFocus = this.element.contains(document.activeElement);
    layout.draw({
      settings: input.settings,
      groups,
      rows: input.rows,
      look: this.#lookOf(input),
    });
    // A redraw put new cards in: the keyboard goes back to its card.
    if (hadFocus && !this.element.contains(document.activeElement)) {
      this.#refocus();
    }
    if (this.#follow && this.#reveal(this.#follow)) {
      this.#refocus();
      this.#follow = undefined;
    }
  }

  /** How the cards look; its version moves when any of it changes. */
  #lookOf(input: CardsInput & { layout: CardsLayout }): CardLook {
    const gallery =
      input.layout === 'gallery' && input.settings.cover === 'image';
    const shown = shownProperties(input.properties, input.settings);
    const movable = input.connected && this.grouped;
    const look = JSON.stringify([shown, movable, gallery, input.connected]);
    if (look !== this.#look) {
      this.#look = look;
      this.#lookVersion += 1;
    }
    return {
      shown,
      icon: (id) => input.page(id)?.icon ?? '',
      cover: gallery ? (id) => this.#cover(id) : undefined,
      hint: this.#hint.id,
      movable,
      version: this.#lookVersion,
    };
  }

  /** Follows database `id`: covers are kept per database. */
  show(id: string | undefined): void {
    this.#covers.show(id);
    this.#at = undefined;
    this.#follow = undefined;
  }

  /** Takes the cards away: the table shows, or no database. */
  hide(): void {
    this.#menu.close();
    this.#layout?.view.dispose();
    this.#layout?.view.element.remove();
    this.#layout = undefined;
  }

  close(): void {
    this.#menu.close();
  }

  /** Puts the keyboard on row `id`'s card, or the first card. */
  focus(id?: string): void {
    const groups = this.#groups;
    const ref = groups && firstCard(groups, id);
    if (ref) this.#reveal(cardKey(ref))?.focus();
  }

  /** Opens the focused card's menu, with its Move to choices. */
  openMenu(): void {
    const ref = this.focused;
    const card = ref && this.#reveal(cardKey(ref));
    if (ref && card) this.#openMenu(ref, card);
  }

  /** Moves the focused card to the trash, with Undo. */
  removeFocused(): void {
    const ref = this.focused;
    if (ref) this.#remove(ref.row);
  }

  /** Moves the focused card to the next or previous group. */
  moveFocused(step: -1 | 1): void {
    const ref = this.focused;
    if (ref) this.#nudge(ref, step, 'group');
  }

  /** Folds or unfolds the group the keyboard is in. */
  foldFocused(): void {
    const at = this.focusedGroup;
    if (at) this.#fold(at.group);
  }

  /** Moves the group the keyboard is in one place. */
  moveFocusedGroup(step: -1 | 1): void {
    const at = this.focusedGroup;
    if (at) this.#moveGroup(at.group, at.lane, step);
  }

  /** Stores `values` on row `rowId`: a row just added to a group. */
  store(rowId: string, values: readonly [Property, PropertyValue][]): void {
    for (const [property, value] of values) {
      this.#options.store(rowId, property, value);
    }
  }

  /** Adds a row to the group the keyboard is in. */
  addToFocusedGroup(): void {
    const at = this.focusedGroup;
    if (at) this.#addTo(at.group, at.lane);
  }

  /** Adds a row to `group`, unfolding it so the new card shows. */
  #addTo(group: CardGroup, lane: string): void {
    const groups = this.#groups;
    if (!groups) return;
    if (group.folded) this.#fold(group);
    this.#options.add(valuesFor(groups, group.key, lane));
  }

  #layoutFor(kind: CardsLayout): CardLayout {
    if (this.#layout?.kind === kind) return this.#layout.view;
    this.hide();
    const view = LAYOUTS[kind](this.#hooks());
    this.#layout = { kind, view };
    this.element.insertBefore(view.element, this.#menu.element);
    return view;
  }

  #cover(id: string): string | null | undefined {
    const page = this.#input?.page(id);
    return page ? this.#covers.of(page) : null;
  }

  #drawEmpty(input: CardsInput): void {
    const none = input.loaded && input.rows.length === 0;
    this.#empty.hidden = input.loaded && !none;
    if (!input.loaded) {
      this.#empty.replaceChildren('Loading rows…');
      return;
    }
    if (!none) return;
    this.#empty.replaceChildren(
      input.narrowed
        ? 'No rows match the filters or search.'
        : 'No rows yet. Add one with New row or a group’s +.',
    );
    if (!input.narrowed && input.connected) {
      const add = () => this.#options.add([]);
      this.#empty.append(button('New row', add, { className: 'small' }));
    }
  }

  #reveal(key: string): HTMLElement | undefined {
    return this.#layout?.view.reveal(key);
  }

  #refocus(): void {
    const key = this.#at;
    if (key) this.#reveal(key)?.focus();
  }

  #hooks(): LayoutHooks {
    const card: CardHooks = {
      open: (ref) => this.#options.peek.open(ref.row),
      keydown: (ref, event) => this.#cardKey(ref, event),
      menu: (ref, opener) => this.#openMenu(ref, opener),
      dragStart: (ref, item, event) =>
        this.#drag.start({ kind: 'card', ref }, item, event),
    };
    return {
      card,
      head: (lane) => this.#headHooks(lane),
      drag: this.#drag,
      accepts: (dragged, target) =>
        this.#input?.connected === true &&
        this.#groups !== undefined &&
        accepts(this.#groups, dragged, target),
      dropped: (dragged, target) => this.#dropped(dragged, target),
    };
  }

  #headHooks(lane: string): GroupHeadHooks {
    const groups = this.#groups;
    const connected = this.#input?.connected === true;
    const addable = connected && (!groups?.by || this.grouped);
    return {
      fold: (group) => this.#fold(group),
      keydown: (group, event) => this.#headKey(group, lane, event),
      add: addable ? (group) => this.#addTo(group, lane) : undefined,
      dragStart:
        connected && groups?.by
          ? (group, head, event) => {
              const dragged: Dragged = { kind: 'group', key: group.key, lane };
              this.#drag.start(dragged, head, event);
            }
          : undefined,
    };
  }

  #remove(row: string): void {
    const { shell, peek } = this.#options;
    if (peek.rowId === row) peek.close();
    shell.run(trashRow(shell, row));
  }

  #cardKey(ref: CardRef, event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey) return;
    this.#options.peek.follow(ref.row);
    if (this.#cardKeyAction(ref, event)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  #cardKeyAction(ref: CardRef, event: KeyboardEvent): boolean {
    const input = this.#input;
    const groups = this.#groups;
    if (!input || !groups) return false;
    const way = wayOf(event.key);
    if (way && event.altKey) return this.#nudgeWay(ref, way, input.layout);
    if (way && !event.shiftKey) {
      const across = this.#layout?.view.across ?? 1;
      const to = cardTowards(groups, ref, way, {
        layout: input.layout,
        across,
      });
      if (to) this.#reveal(cardKey(to))?.focus();
      // At an edge an arrow does nothing, rather than scroll the view.
      return to !== undefined || event.key.startsWith('Arrow');
    }
    return this.#cardCommandKey(ref, event, input.connected);
  }

  #cardCommandKey(
    ref: CardRef,
    event: KeyboardEvent,
    connected: boolean,
  ): boolean {
    switch (event.key) {
      case ' ':
        this.#options.peek.show(ref.row);
        return true;
      case 'F10':
      case 'ContextMenu':
        if (event.key === 'F10' && !event.shiftKey) return false;
        this.openMenu();
        return true;
      case 'Delete':
        // Offline the key does nothing here, as in the table.
        if (connected) this.#remove(ref.row);
        return connected;
      case 'Escape':
        this.#options.leave();
        return true;
      default:
        return false;
    }
  }

  /**
   * Alt and an arrow: on the board, Left and Right to the next column and
   * Up and Down to the next lane; in a list, Up and Down to the next group.
   */
  #nudgeWay(ref: CardRef, way: Way, layout: CardsLayout): boolean {
    const step = way === 'left' || way === 'up' ? -1 : 1;
    const sideways = way === 'left' || way === 'right';
    if (layout === 'board') this.#nudge(ref, step, sideways ? 'group' : 'lane');
    else if (layout === 'list' && !sideways) this.#nudge(ref, step, 'group');
    else return false;
    return true;
  }

  #nudge(ref: CardRef, step: -1 | 1, by: 'group' | 'lane'): void {
    const target = this.#groups && nudged(this.#groups, ref, step, by);
    if (!target) return;
    didAction('database-card-moved-by-key');
    this.#move(ref, target);
  }

  #headKey(group: CardGroup, lane: string, event: KeyboardEvent): void {
    const list = this.#input?.layout === 'list';
    if (!event.altKey || event.ctrlKey || event.metaKey) return;
    const back = list ? 'ArrowUp' : 'ArrowLeft';
    const on = list ? 'ArrowDown' : 'ArrowRight';
    if (event.key !== back && event.key !== on) return;
    event.preventDefault();
    this.#moveGroup(group, lane, event.key === back ? -1 : 1);
  }

  #fold(group: CardGroup): void {
    if (!group.fold) return;
    this.#options.changeView((s) => withFolded(s, group.fold, !group.folded));
  }

  #moveGroup(group: CardGroup, lane: string, step: -1 | 1): void {
    const groups = this.#groups;
    if (!groups || !this.#input?.connected) return;
    const change = groupMoved(groups, group, placeOf(groups, group) + step);
    if (!change) return;
    this.#at = headKey(lane, group);
    this.#options.changeView(change);
  }

  #dropped(dragged: Dragged, target: DropTarget): void {
    if (dragged.kind === 'card') {
      didAction('database-card-dragged');
      this.#move(dragged.ref, target);
      return;
    }
    const groups = this.#groups;
    if (!groups) return;
    // A lane's head drags among lanes, a column's among columns.
    const own = groups.lanes && dragged.lane === ONE_LANE;
    const pool = own ? (groups.lanes ?? []) : groups.groups;
    const group = pool.find((g) => g.key === dragged.key);
    const onto = pool.find((g) => g.key === target.group);
    if (!group || !onto) return;
    const change = groupMoved(groups, group, placeOf(groups, onto));
    if (change) this.#options.changeView(change);
  }

  /** Moves the card at `ref` to `target`, saying so with Undo. */
  #move(ref: CardRef, target: DropTarget): void {
    const groups = this.#groups;
    const row = this.#input?.rows.find((r) => r.id === ref.row);
    if (!groups || !row || !this.#input?.connected) return;
    const changes = changesFor(groups, row, ref, target);
    if (changes.length === 0) return;
    const { store, shell } = this.#options;
    for (const [property, value] of changes) store(row.id, property, value);
    this.#at = cardKey({ ...ref, ...target });
    this.#follow = this.#at;
    const title = row.title || 'Untitled';
    shell.showNotice(`Moved “${title}” to ${targetName(groups, target)}.`, {
      label: 'Undo',
      name: `Undo moving ${title}`,
      run: () => {
        for (const [property, , before] of changes) {
          store(row.id, property, before);
        }
      },
    });
    // The card left its column: the keyboard follows it there.
    requestAnimationFrame(() => this.#refocus());
  }

  #openMenu(ref: CardRef, opener: HTMLElement): void {
    const groups = this.#groups;
    const row = this.#input?.rows.find((r) => r.id === ref.row);
    if (!groups || !row) return;
    const { peek } = this.#options;
    const choices: CardMenuChoice[] = [
      { label: 'Open as page', run: () => peek.open(row.id) },
      { label: 'Open beside the view', run: () => peek.show(row.id) },
      ...this.#moveChoices(ref, groups),
    ];
    if (this.#input?.connected) {
      const remove = () => this.#remove(row.id);
      choices.push({ label: 'Delete', separator: true, run: remove });
    }
    this.#menu.open(opener, `${row.title || 'Untitled'}: actions`, choices);
  }

  #moveChoices(ref: CardRef, groups: CardGroups): CardMenuChoice[] {
    const by = groups.by;
    if (!by || !this.grouped || !this.#input?.connected) return [];
    return columnsOf(groups, ref.lane)
      .filter((g) => g.key !== ref.group)
      .map((g, at) => ({
        label: g.name,
        ...(at === 0 ? { group: `Move to (${by.name})`, separator: true } : {}),
        run: () => this.#move(ref, { group: g.key, lane: ref.lane }),
      }));
  }
}

/** The first card of row `id`, or the first card shown. */
function firstCard(groups: CardGroups, id?: string): CardRef | undefined {
  const lanes = groups.lanes ?? [{ key: ONE_LANE, columns: groups.groups }];
  for (const lane of lanes) {
    for (const group of lane.columns) {
      if (group.folded) continue;
      const row = id ? group.rows.find((r) => r.id === id) : group.rows[0];
      if (row) return { row: row.id, group: group.key, lane: lane.key };
    }
  }
  return undefined;
}
