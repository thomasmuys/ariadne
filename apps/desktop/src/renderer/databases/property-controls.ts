import {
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

/** What Add a property and Duplicate say once a database is full. */
export const FULL_TEXT = `This database has ${MAX_DATABASE_PROPERTIES} properties, the most it can have. Delete one to add another.`;

export interface ControlsContext {
  api: Pick<AriadneBridge, 'call'>;
  notify: ShowNotice;
  showError(error: unknown): void;
  /** The block's state, shared: these change its tab stop and drag. */
  state: BlockState;
  source: RowSource;
  editors: Editors;
  list: HTMLElement;
  draw(): void;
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
  followDrags(context.list, {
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
  });
  const focused = () =>
    source.current()?.properties.find((p) => p.id === state.roving);
  const openMenu = (property: Property, focus: MenuFocus) => {
    const row = source.current();
    if (!state.connected || !row) return;
    const roving = (id: string | undefined) => {
      state.roving = id;
    };
    editors.menu(
      property,
      (done) =>
        menuOf(property, { row, state, actions, done, reorder, roving }),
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
        context.showError(new Error(FULL_TEXT));
        return;
      }
      anchor.scrollIntoView({ block: 'nearest' });
      editors.add(anchor);
    },
    duplicate() {
      const property = focused();
      if (!property || !state.connected) return;
      if (full(source.current())) context.showError(new Error(FULL_TEXT));
      else actions.duplicate(property);
    },
  };
}

/** Whether a database has as many properties as it can. */
export const full = (row: RowProperties | undefined) =>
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
}

/** `property`'s menu, acting through the block's actions. */
function menuOf(
  property: Property,
  { row, state, actions, done, reorder, roving }: MenuContext,
) {
  const can = (step: -1 | 1) =>
    moveTarget(row, state, property.id, step) !== undefined;
  return createPropertyMenu({
    property,
    canMoveUp: can(-1),
    canMoveDown: can(1),
    fullText: full(row) ? FULL_TEXT : undefined,
    rename: (name) => actions.rename(property, name),
    previewRetype: (type) => actions.previewRetype(property, type),
    retype: (type) => actions.retype(property, type),
    setFormat: (format) => actions.setFormat(property, format),
    duplicate() {
      done();
      actions.duplicate(property);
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
      actions.remove(property);
    },
    done,
  });
}
