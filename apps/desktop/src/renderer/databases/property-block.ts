import {
  isSetByAriadne,
  type Property,
  type PropertyValue,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { createEditors } from './property-editors.ts';
import { propertyLine } from './property-line.ts';
import { createRowSource } from './row-source.ts';
import { foldLabel, keyAction, shownProperties } from './property-state.ts';

export interface PropertyBlockOptions {
  /** The section under the page's title that holds the block. */
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent' | 'openWebLink'>;
  showError(error: unknown): void;
  /** Takes the keyboard when Escape leaves the block. */
  onLeave(): void;
}

export interface PropertyBlock {
  /**
   * Shows the properties of row page `id` of database `databaseId`, or
   * hides the block (undefined).
   */
  show(row: { id: string; databaseId: string } | undefined): void;
  setConnected(connected: boolean): void;
  /** Whether a row's properties show, for commands. */
  readonly showing: boolean;
  /** Opens Add a property. */
  add(): void;
  /** Shows or hides the empty properties. */
  toggleEmpty(): void;
}

/**
 * A row page's properties under its title (#933): one line per property
 * with its name and value, editable in place from the keyboard. The values
 * are one tab stop: Up and Down move, Enter edits, Escape leaves an edit
 * and then the block, Delete takes a value off. Empty properties fold away
 * behind Show empty properties, and Add a property ends the block.
 */
export function createPropertyBlock(
  options: PropertyBlockOptions,
): PropertyBlock {
  const { root, api, showError } = options;
  const { list, fold, addButton } = frame(root, {
    toggleEmpty: () => toggleEmpty(),
    add: () => editors.add(addButton),
  });
  const toggleEmpty = () => {
    state.showEmpty = !state.showEmpty;
    draw();
  };

  const state = {
    rowId: undefined as string | undefined,
    connected: true,
    showEmpty: false,
    /** Properties shown though empty: just added or just cleared. */
    keep: new Set<string>(),
    /** The property whose value holds the tab stop. */
    roving: undefined as string | undefined,
    /** A redraw waited for a field or popover on a value. */
    held: false,
  };
  const source = createRowSource({ api, showError, changed: () => draw() });
  const { current } = source;
  const cell = (id: string) =>
    list.querySelector<HTMLElement>(`[data-property="${CSS.escape(id)}"]`);
  const store = (property: Property, value: PropertyValue | null) => {
    if (value === null) state.keep.add(property.id);
    source.store(property, value);
  };

  function draw(): void {
    // Never under the keys: a field or menu open on a value waits.
    if (editors.open) {
      state.held = true;
      return;
    }
    state.held = false;
    const row = current();
    root.hidden = !row;
    if (!row) return;
    const hadFocus = list.contains(document.activeElement);
    const { shown, folded } = shownProperties(row, state.showEmpty, state.keep);
    if (!shown.some((p) => p.id === state.roving)) state.roving = shown[0]?.id;
    list.replaceChildren(
      ...shown.map((property) =>
        propertyLine(property, row, {
          roving: property.id === state.roving,
          connected: state.connected,
          edit: () => edit(property),
          openLink: (url) => void api.openWebLink(url).catch(showError),
        }),
      ),
    );
    list.hidden = shown.length === 0;
    fold.hidden = folded === 0;
    fold.textContent = foldLabel(folded, state.showEmpty);
    fold.setAttribute('aria-expanded', String(state.showEmpty));
    addButton.disabled = !state.connected;
    if (hadFocus && state.roving) cell(state.roving)?.focus();
  }

  const editors = createEditors({
    api,
    showError,
    current,
    cell: (id) => cell(id) ?? undefined,
    store,
    added(property) {
      state.keep.add(property.id);
      state.roving = property.id;
      source.added(property);
      cell(property.id)?.focus();
    },
    closed: () => {
      if (state.held) draw();
    },
  });
  const edit = (property: Property, typed?: string) => {
    if (state.connected) editors.edit(property, typed);
  };

  followKeys(list, {
    property: (id) => current()?.properties.find((p) => p.id === id),
    busy: () => editors.open,
    edit,
    clear(property) {
      if (!isSetByAriadne(property.type) && state.connected) {
        store(property, null);
      }
    },
    leave: options.onLeave,
    focused(id) {
      state.roving = id;
    },
  });

  return {
    get showing() {
      return current() !== undefined;
    },
    add: () => {
      addButton.scrollIntoView({ block: 'nearest' });
      editors.add(addButton);
    },
    toggleEmpty,
    show(next) {
      if (next?.id === state.rowId) {
        // Moved into another database: its properties are others.
        const row = current();
        if (next && row && row.databaseId !== next.databaseId) source.reload();
        return;
      }
      // Keep what is being typed before the block moves to another row.
      editors.close();
      state.rowId = next?.id;
      state.keep = new Set();
      state.roving = undefined;
      source.follow(next?.id);
      draw();
    },
    setConnected(connected) {
      state.connected = connected;
      if (!connected) editors.close();
      draw();
    },
  };
}

interface KeyContext {
  property(id: string | undefined): Property | undefined;
  /** A field or popover is open on a value and has the keys. */
  busy(): boolean;
  edit(property: Property, typed?: string): void;
  clear(property: Property): void;
  leave(): void;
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
