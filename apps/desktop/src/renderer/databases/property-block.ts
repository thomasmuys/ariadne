import {
  isEmptyValue,
  isSetByAriadne,
  type Property,
  type PropertyValue,
  type RowProperties,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import type { ShowNotice } from '../notice.ts';
import { createPropertyControls } from './property-controls.ts';
import { createEditors, type Editors } from './property-editors.ts';
import { propertyLine } from './property-line.ts';
import type { MenuFocus } from './property-menu.ts';
import { createRowSource, type RowSource } from './row-source.ts';
import {
  foldLabel,
  keyAction,
  freshState,
  shownProperties,
  type BlockState,
} from './property-state.ts';

export interface PropertyBlockOptions {
  /** The section under the page's title that holds the block. */
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent' | 'openWebLink'>;
  showError(error: unknown): void;
  /** Says a value was cleared, with its Undo, in the window's notice bar. */
  notify: ShowNotice;
  /** Takes the keyboard when Escape leaves the block. */
  onLeave(): void;
  /** Stops listening outside the block once it aborts (its table gone). */
  signal?: AbortSignal | undefined;
  /**
   * The rows are a project's tasks (#1162): only the types tasks can have
   * are offered, and a relation links one way.
   */
  ofTasks?: boolean | undefined;
}

export interface PropertyBlock {
  /**
   * Shows the properties of row page `id` of database `databaseId`, or
   * hides the block (undefined).
   */
  show(row: { id: string; databaseId: string } | undefined): void;
  setConnected(connected: boolean): void;
  /**
   * Reads the row's properties again, when something the block doesn't
   * follow changed them (a task's values, set through its own store). What
   * is being edited stays; the redraw waits for it.
   */
  reload(): void;
  /** Whether a row's properties show, for commands. */
  readonly showing: boolean;
  /** Opens Add a property. */
  add(): void;
  /** Shows or hides the empty properties. */
  toggleEmpty(): void;
  /** The property whose value has the block's tab stop, for commands. */
  readonly focused: Property | undefined;
  /** Opens the focused property's menu, the keyboard at `focus`. */
  openMenu(focus: MenuFocus): void;
  /** Moves the focused property up (-1) or down (1) past the next one shown. */
  move(step: -1 | 1): void;
  /** Duplicates the focused property. */
  duplicate(): void;
}

/**
 * A row page's properties under its title (#933): one line per property
 * with its name and value, editable in place from the keyboard. The values
 * are one tab stop: Up and Down move, Enter edits, Escape leaves an edit
 * and then the block, Delete takes a value off. Empty properties fold away
 * behind Show empty properties, and Add a property ends the block.
 */
/** For the page's own block, which lives as long as the window. */
const FOREVER = new AbortController().signal;

export function createPropertyBlock(
  options: PropertyBlockOptions,
): PropertyBlock {
  const { root, api, showError, signal = FOREVER } = options;
  const { list, fold, addButton } = frame(root, {
    toggleEmpty: () => block.toggleEmpty(),
    add: () => block.add(),
  });

  const state = freshState();
  const source = createRowSource({ api, showError, changed: draw, signal });
  const { current } = source;
  const cell = (id: string) => cellIn(list, id);
  const store: Store = (property, value, forRow) => {
    if (value === null) state.keep.add(property.id);
    source.store(property, value, forRow);
  };

  function draw(): void {
    // Never under the keys: a field or menu open on a value waits, as does
    // a drag.
    if (editors.open || state.dragging) {
      state.held = true;
      return;
    }
    state.held = false;
    const row = current();
    root.hidden = !row;
    if (!row) return;
    const hadFocus = list.contains(document.activeElement);
    const folded = drawLines(list, row, state, {
      edit,
      menu: (property) => openMenu(property, 'name'),
      openLink: (url) => void api.openWebLink(url).catch(showError),
    });
    drawFoot({ fold, addButton }, folded, state);
    if (hadFocus && state.roving) cell(state.roving)?.focus();
  }

  const editors = createEditors({
    api,
    showError,
    ofTasks: options.ofTasks,
    current,
    rowId: source.rowId,
    cell: (id) => cell(id) ?? undefined,
    store,
    added(property, focus) {
      state.keep.add(property.id);
      if (focus) state.roving = property.id;
      source.added(property);
      if (focus) cell(property.id)?.focus();
    },
    closed: () => {
      if (state.held) draw();
    },
  });
  const edit = (property: Property, typed?: string) => {
    if (state.connected) editors.edit(property, typed);
  };
  const controls = createPropertyControls({
    api,
    ofTasks: options.ofTasks,
    notify: options.notify,
    showError,
    state,
    source,
    editors,
    list,
    draw,
    signal,
  });
  const { openMenu, reorder } = controls;

  followKeys(list, {
    property: (id) => current()?.properties.find((p) => p.id === id),
    busy: () => editors.open,
    edit,
    clear: (property) =>
      state.connected &&
      clearWithUndo(property, current(), source.rowId(), {
        store,
        notify: options.notify,
      }),
    leave: options.onLeave,
    menu: (property) => openMenu(property, 'name'),
    reorder,
    focused(id) {
      state.roving = id;
    },
  });

  const block: PropertyBlock = {
    get showing() {
      return current() !== undefined;
    },
    get focused() {
      return controls.focused();
    },
    openMenu: controls.openFocusedMenu,
    move: controls.moveFocused,
    duplicate: controls.duplicate,
    add: () => controls.add(addButton),
    toggleEmpty() {
      state.showEmpty = !state.showEmpty;
      draw();
    },
    show: (next) => showRow(next, { source, editors, state, draw }),
    reload: () => source.reload(),
    setConnected(connected) {
      if (connected === state.connected) return;
      state.connected = connected;
      if (!connected) editors.close();
      draw();
      // Changes sent while the host was away are lost: ask again.
      if (connected) source.reload();
    },
  };
  return block;
}

export type Store = (p: Property, v: PropertyValue | null, row: string) => void;

/** Follows row `next` (none for undefined), or reloads it if it moved. */
function showRow(
  next: { id: string; databaseId: string } | undefined,
  {
    source,
    editors,
    state,
    draw,
  }: {
    source: RowSource;
    editors: Editors;
    state: BlockState;
    draw(): void;
  },
): void {
  if (next?.id === source.rowId()) {
    // Moved into another database: its properties are others.
    const row = source.current();
    if (next && row && row.databaseId !== next.databaseId) source.reload();
    return;
  }
  // Keep what is being typed before the block moves to another row.
  editors.close();
  state.keep = new Set();
  state.roving = undefined;
  source.follow(next?.id);
  draw();
}

/** The value button of property `id` in `list`, if drawn. */
const cellIn = (list: HTMLElement, id: string) =>
  list.querySelector<HTMLElement>(`[data-property="${CSS.escape(id)}"]`);

/** Delete on a value: takes it off, with an Undo that puts it back. */
export function clearWithUndo(
  property: Property,
  row: RowProperties | undefined,
  forRow: string | undefined,
  { store, notify }: { store: Store; notify: ShowNotice },
): void {
  const before = row?.values[property.id];
  if (!forRow || isSetByAriadne(property.type)) return;
  if (before === undefined || isEmptyValue(before)) return;
  store(property, null, forRow);
  notify(`${property.name} cleared.`, {
    label: 'Undo',
    name: `Undo clearing ${property.name}`,
    run: () => store(property, before, forRow),
  });
}

/** What a line's buttons do. */
interface LineActions {
  edit(property: Property): void;
  menu(property: Property): void;
  openLink(url: string): void;
}

/**
 * Draws a line per shown property in `list`, giving the tab stop to the
 * first when its holder is gone. Returns how many empty ones fold away.
 */
function drawLines(
  list: HTMLElement,
  row: RowProperties,
  state: BlockState,
  actions: LineActions,
): number {
  const { shown, folded } = shownProperties(row, state.showEmpty, state.keep);
  if (!shown.some((p) => p.id === state.roving)) state.roving = shown[0]?.id;
  list.replaceChildren(
    ...shown.map((property) =>
      propertyLine(property, row, {
        roving: property.id === state.roving,
        connected: state.connected,
        edit: () => actions.edit(property),
        menu: () => actions.menu(property),
        openLink: actions.openLink,
      }),
    ),
  );
  list.hidden = shown.length === 0;
  return folded;
}

/** Show empty properties and Add a property, as the row and host stand. */
function drawFoot(
  { fold, addButton }: { fold: HTMLElement; addButton: HTMLElement },
  folded: number,
  { showEmpty, connected }: { showEmpty: boolean; connected: boolean },
): void {
  fold.hidden = folded === 0;
  fold.textContent = foldLabel(folded, showEmpty);
  fold.setAttribute('aria-expanded', String(showEmpty));
  // aria-disabled, not disabled: a host restart must not drop the focus.
  if (connected) addButton.removeAttribute('aria-disabled');
  else addButton.setAttribute('aria-disabled', 'true');
}

interface KeyContext {
  property(id: string | undefined): Property | undefined;
  /** A field or popover is open on a value and has the keys. */
  busy(): boolean;
  edit(property: Property, typed?: string): void;
  clear(property: Property): void;
  leave(): void;
  menu(property: Property): void;
  reorder(property: Property, step: -1 | 1): void;
  /** A value took the focus: it holds the tab stop now. */
  focused(id: string): void;
}

/** The values' keys (`keyAction`) and their one tab stop. */
function followKeys(list: HTMLElement, context: KeyContext): void {
  const cells = () => [
    ...list.querySelectorAll<HTMLElement>('.property-value'),
  ];
  list.addEventListener('keydown', (event) => {
    const target = event.target as HTMLElement;
    const property = context.property(target.dataset.property);
    if (!property || context.busy()) return;
    const all = cells();
    const action = keyAction(event, {
      at: all.indexOf(target),
      last: all.length - 1,
      type: property.type,
    });
    if (!action) return;
    event.preventDefault();
    if (action.kind === 'move') all[action.to]?.focus();
    else if (action.kind === 'leave') context.leave();
    else if (action.kind === 'clear') context.clear(property);
    else if (action.kind === 'menu') context.menu(property);
    else if (action.kind === 'reorder') context.reorder(property, action.step);
    else context.edit(property, action.typed);
  });
  list.addEventListener('focusin', (event) => {
    const id = (event.target as HTMLElement).dataset.property;
    if (!id) return;
    context.focused(id);
    for (const other of cells()) {
      other.tabIndex = other.dataset.property === id ? 0 : -1;
    }
  });
}

/** The block's list, Show empty properties and Add a property, in `root`. */
function frame(
  root: HTMLElement,
  actions: { toggleEmpty(): void; add(): void },
): {
  list: HTMLElement;
  fold: HTMLButtonElement;
  addButton: HTMLButtonElement;
} {
  const list = el('ul', { className: 'property-list' });
  list.setAttribute('aria-label', 'Properties');
  const fold = button('', actions.toggleEmpty, {
    className: 'quiet small property-fold',
  });
  const addButton = button('Add a property', actions.add, {
    className: 'quiet small property-add',
    title: 'Add a property to every row of this database',
  });
  addButton.setAttribute('aria-haspopup', 'dialog');
  addButton.setAttribute('aria-expanded', 'false');
  root.append(list, el('div', { className: 'property-foot' }, fold, addButton));
  return { list, fold, addButton };
}
