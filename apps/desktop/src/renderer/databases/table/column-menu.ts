import {
  DATABASE_FULL_TEXT,
  MAX_DATABASE_PROPERTIES,
  type Property,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import type { ShowNotice } from '../../notice.ts';
import { openPopover, type OpenPopover } from '../popover.ts';
import { createPropertyActions } from '../property-actions.ts';
import { createPropertyMenu } from '../property-menu.ts';
import type { SortWay } from '../views/view-columns.ts';

/*
 * A table column's menu (#996): the property block's own menu (#934) under
 * the column's heading, to rename, retype, duplicate and delete the
 * property, each with Undo in the notice bar, and to move it left or right
 * or hide it in the view shown (#997).
 */

export interface ColumnMenusOptions {
  api: Pick<AriadneBridge, 'call'>;
  notify: ShowNotice;
  showError(error: unknown): void;
  /** The properties the view shows, in its order. */
  properties(): readonly Property[];
  /** Moves column `id` one place left or right in the view. */
  move(id: string, step: -1 | 1): void;
  /** Hides column `id` in the view. */
  hide(id: string): void;
  /** Property `id`'s heading button, if drawn. */
  heading(id: string): HTMLButtonElement | undefined;
  /** Gives property `id`'s column the keyboard once it shows. */
  reveal(id: string): void;
  /** The menu closed. */
  closed(): void;
  /** Sorts the view by column `id` alone, or takes its sort off (null). */
  sort?: ((id: string, way: SortWay) => void) | undefined;
  /** How the view sorts by column `id` now, if it does. */
  sorted?: ((id: string) => 'ascending' | 'descending' | undefined) | undefined;
  /**
   * Whether column `id` is built in (a task's status, #1172): it can be
   * sorted, moved and hidden, but not renamed, retyped or deleted.
   */
  builtIn?: ((id: string) => boolean) | undefined;
}

export interface ColumnMenus {
  /** Opens property `id`'s menu under its heading. */
  open(id: string): void;
  close(): void;
  readonly isOpen: boolean;
}

export function createColumnMenus(options: ColumnMenusOptions): ColumnMenus {
  const { api, showError } = options;
  let popover: OpenPopover | undefined;
  const actions = createPropertyActions({
    api,
    notify: options.notify,
    showError,
    reveal: options.reveal,
  });

  function open(id: string): void {
    const all = options.properties();
    const at = all.findIndex((p) => p.id === id);
    const property = all[at];
    const anchor = options.heading(id);
    if (!property || !anchor || popover) return;
    // Renamed in the menu: the notices and Undo after use the new name.
    let named = property;
    const done = () => {
      mine.close(true);
    };
    const menu = createPropertyMenu({
      property,
      showError,
      canMoveUp: at > 0,
      canMoveDown: at < all.length - 1,
      sideways: true,
      builtIn: options.builtIn?.(id) ?? false,
      ...(options.sort
        ? {
            sort: (way: SortWay) => {
              done();
              options.sort?.(named.id, way);
            },
            sorted: options.sorted?.(id),
          }
        : {}),
      fullText:
        all.length >= MAX_DATABASE_PROPERTIES ? DATABASE_FULL_TEXT : undefined,
      rename: (name) =>
        actions.rename(named, name).then(() => {
          named = { ...named, name };
        }),
      previewRetype: (type) => actions.previewRetype(named, type),
      retype: (type) => actions.retype(named, type),
      setFormat: (format) => actions.setFormat(named, format),
      rollup: {
        own: all,
        related: (databaseId) =>
          api.call('databases.properties', { id: databaseId }),
        set: (input, was) => actions.setRollup(named, input, was),
      },
      formula: {
        own: all,
        set: (expression, was) => actions.setFormula(named, expression, was),
      },
      duplicate() {
        done();
        actions.duplicate(named);
      },
      move(step) {
        done();
        options.reveal(named.id);
        options.move(named.id, step);
      },
      hide() {
        done();
        options.hide(named.id);
      },
      remove() {
        done();
        actions.remove(named);
      },
      done,
    });
    anchor.setAttribute('aria-expanded', 'true');
    const mine: OpenPopover = openPopover(anchor, menu.element, () => {
      // A name typed and not saved yet is kept however the menu closes.
      menu.close();
      anchor.setAttribute('aria-expanded', 'false');
      if (popover === mine) popover = undefined;
      options.closed();
    });
    popover = mine;
    menu.focus('name');
  }

  return {
    open,
    close: () => popover?.close(),
    get isOpen() {
      return popover !== undefined;
    },
  };
}
