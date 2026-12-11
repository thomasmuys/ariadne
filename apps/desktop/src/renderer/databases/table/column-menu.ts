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

/*
 * A table column's menu (#996): the property block's own menu (#934) under
 * the column's heading, to rename, retype, duplicate, move left or right
 * and delete the property, each with Undo in the notice bar.
 */

export interface ColumnMenusOptions {
  api: Pick<AriadneBridge, 'call'>;
  notify: ShowNotice;
  showError(error: unknown): void;
  /** The database's properties, in order. */
  properties(): readonly Property[];
  /** Property `id`'s heading button, if drawn. */
  heading(id: string): HTMLButtonElement | undefined;
  /** Gives property `id`'s column the keyboard once it shows. */
  reveal(id: string): void;
  /** The menu closed. */
  closed(): void;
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

  function move(property: Property, step: -1 | 1): void {
    const at = options.properties().findIndex((p) => p.id === property.id);
    if (at < 0) return;
    options.reveal(property.id);
    api
      .call('databases.moveProperty', {
        propertyId: property.id,
        to: at + step,
      })
      .catch(showError);
  }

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
      fullText:
        all.length >= MAX_DATABASE_PROPERTIES ? DATABASE_FULL_TEXT : undefined,
      rename: (name) =>
        actions.rename(named, name).then(() => {
          named = { ...named, name };
        }),
      previewRetype: (type) => actions.previewRetype(named, type),
      retype: (type) => actions.retype(named, type),
      setFormat: (format) => actions.setFormat(named, format),
      duplicate() {
        done();
        actions.duplicate(named);
      },
      move(step) {
        done();
        move(named, step);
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
      menu.saveName();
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
