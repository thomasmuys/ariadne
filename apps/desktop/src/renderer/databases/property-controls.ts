import {
  DATABASE_FULL_TEXT,
  MAX_DATABASE_PROPERTIES,
  type Property,
  type RowProperties,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import type { ShowNotice } from '../notice.ts';
import {
  createPropertyActions,
  type PropertyActions,
} from './property-actions.ts';
import { followDrags } from './property-drag.ts';
import type { Editors } from './property-editors.ts';
import { createPropertyMenu, type MenuFocus } from './property-menu.ts';
import {
  reorderTarget,
  shownProperties,
  type BlockState,
} from './property-state.ts';
import type { RowSource } from './row-source.ts';

/*
 * What the property block does to properties themselves (#934): their
 * menu, moves by key and by drag, and copies, kept apart from editing
 * values.
 */

export interface ControlsContext {
  api: Pick<AriadneBridge, 'call'>;
  notify: ShowNotice;
  showError(error: unknown): void;
  /** The block's state, shared: these change its tab stop and drag. */
  state: BlockState;
  source: RowSource;
  /** Stops listening outside the block once it aborts (its table gone). */
  signal: AbortSignal;
  editors: Editors;
  list: HTMLElement;
  draw(): void;
  /**
   * The rows are a project's tasks (#1162): only the types tasks can have
   * are offered, and a relation links one way.
   */
  ofTasks?: boolean | undefined;
}

export interface PropertyControls {
  openMenu(property: Property, focus: MenuFocus): void;
  reorder(property: Property, step: -1 | 1): void;
  /** The property whose value has the tab stop. */
  focused(): Property | undefined;
  /** Duplicates the focused property, or says the database is full. */
  duplicate(): void;
  /** Opens the focused property's menu, the keyboard at `focus`. */
  openFocusedMenu(focus: MenuFocus): void;
  /** Moves the focused property past the next one shown. */
  moveFocused(step: -1 | 1): void;
  /** Opens Add a property under `anchor`, or says the database is full. */
  add(anchor: HTMLElement): void;
}

export function createPropertyControls(
  context: ControlsContext,
): PropertyControls {
  const { state, source, editors } = context;
  const actions = createPropertyActions({
    ...context,
    reveal(id) {
      state.keep.add(id);
      state.roving = id;
    },
  });
  const reorder = (property: Property, step: -1 | 1) => {
    if (!state.connected) return;
    const to = moveTarget(source.current(), state, property.id, step);
    if (to === undefined) return;
    state.roving = property.id;
    source.move(property.id, to);
  };
  followDrags(
    context.list,
    {
      order: () => source.current()?.properties.map((p) => p.id) ?? [],
      move(id, to) {
        if (!state.connected) return;
        state.roving = id;
        source.move(id, to);
      },
      dragging(on) {
        state.dragging = on;
        if (!on && state.held) context.draw();
      },
    },
    context.signal,
  );
  followActive(context.list, state, context.signal);
  const focused = () =>
    state.active
      ? source.current()?.properties.find((p) => p.id === state.roving)
      : undefined;
  const openMenu = (property: Property, focus: MenuFocus) => {
    const row = source.current();
    if (!state.connected || !row) return;
    const roving = (id: string | undefined) => {
      state.roving = id;
    };
    editors.menu(
      property,
      (done) =>
        menuOf(property, {
          row,
          state,
          actions,
          done,
          reorder,
          roving,
          showError: context.showError,
          related: (id) => context.api.call('databases.properties', { id }),
          ofTasks: context.ofTasks,
        }),
      focus,
    );
  };
  return {
    openMenu,
    reorder,
    focused,
    openFocusedMenu(focus) {
      const property = focused();
      if (property) openMenu(property, focus);
    },
    moveFocused(step) {
      const property = focused();
      if (property) reorder(property, step);
    },
    add(anchor) {
      if (!state.connected) return;
      if (full(source.current())) {
        context.showError(new Error(DATABASE_FULL_TEXT));
        return;
      }
      anchor.scrollIntoView({ block: 'nearest' });
      editors.add(anchor);
    },
    duplicate() {
      const property = focused();
      if (!property || !state.connected) return;
      if (full(source.current()))
        context.showError(new Error(DATABASE_FULL_TEXT));
      else actions.duplicate(property);
    },
  };
}

/** Where the keyboard can go and still count as in the block. */
const BESIDE = '.property-popover, #palette, #notice';

/**
 * Keeps `state.active`: on once a value takes the keyboard, off once it
 * goes anywhere else in the window than the block's menus and the palette.
 */
function followActive(
  list: HTMLElement,
  state: BlockState,
  signal: AbortSignal,
): void {
  const block = list.parentElement ?? list;
  list.addEventListener('focusin', () => {
    state.active = true;
  });
  document.addEventListener(
    'focusin',
    (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (block.contains(target) || target.closest(BESIDE)) return;
      state.active = false;
    },
    { signal },
  );
}

/** Whether a database has as many properties as it can. */
const full = (row: RowProperties | undefined) =>
  (row?.properties.length ?? 0) >= MAX_DATABASE_PROPERTIES;

/** Where property `id` goes moving `step` past its neighbour on screen. */
function moveTarget(
  row: RowProperties | undefined,
  { showEmpty, keep }: Pick<BlockState, 'showEmpty' | 'keep'>,
  id: string,
  step: -1 | 1,
): number | undefined {
  if (!row) return undefined;
  const { shown } = shownProperties(row, showEmpty, keep);
  return reorderTarget(
    row.properties.map((p) => p.id),
    shown.map((p) => p.id),
    id,
    step,
  );
}

interface MenuContext {
  row: RowProperties;
  state: BlockState;
  actions: PropertyActions;
  done(): void;
  reorder(property: Property, step: -1 | 1): void;
  /** Gives the tab stop to property `id`, or the first one (undefined). */
  roving(id: string | undefined): void;
  showError(error: unknown): void;
  /** The properties of a database a relation links, for a rollup's menu. */
  related(databaseId: string): Promise<Property[]>;
  ofTasks: boolean | undefined;
}

/** `property`'s menu, acting through the block's actions. */
function menuOf(
  property: Property,
  {
    row,
    state,
    actions,
    done,
    reorder,
    roving,
    showError,
    related,
    ofTasks,
  }: MenuContext,
) {
  const can = (step: -1 | 1) =>
    moveTarget(row, state, property.id, step) !== undefined;
  // Renamed in the menu: the notices and Undo after use the new name.
  let named = property;
  return createPropertyMenu({
    property,
    ofTasks,
    showError,
    canMoveUp: can(-1),
    canMoveDown: can(1),
    fullText: full(row) ? DATABASE_FULL_TEXT : undefined,
    rename: (name) =>
      actions.rename(named, name).then(() => {
        named = { ...named, name };
      }),
    previewRetype: (type) => actions.previewRetype(named, type),
    retype: (type) => actions.retype(named, type),
    setFormat: (format) => actions.setFormat(named, format),
    rollup: {
      own: row.properties,
      related,
      set: (input, was) => actions.setRollup(named, input, was),
    },
    formula: {
      own: row.properties,
      set: (expression, was) => actions.setFormula(named, expression, was),
    },
    duplicate() {
      done();
      actions.duplicate(named);
    },
    move(step) {
      done();
      reorder(property, step);
    },
    remove() {
      // The keyboard goes on to the next property, or the one before.
      const { shown } = shownProperties(row, state.showEmpty, state.keep);
      const at = shown.findIndex((p) => p.id === property.id);
      roving((shown[at + 1] ?? shown[at - 1])?.id);
      done();
      actions.remove(named);
    },
    done,
  });
}
