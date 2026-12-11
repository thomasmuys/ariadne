import {
  hasChoices,
  isSetByAriadne,
  type DateValue,
  type Property,
  type PropertyValue,
  type RowProperties,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { createAddPropertyForm } from './add-property.ts';
import { createChoiceMenu } from './choice-menu.ts';
import { createDateEditor } from './date-editor.ts';
import { openPopover, type OpenPopover } from './popover.ts';
import { editInPlace, type TextEdit } from './property-line.ts';
import { TYPED, valueOf } from './property-state.ts';

/*
 * What opens on a row's value (#933): a field in place for text, the option
 * menu, the date editor, and the Add a property form. One at a time; the
 * block holds its redraws while one is open.
 */

export interface EditorsContext {
  api: Pick<AriadneBridge, 'call'>;
  showError(error: unknown): void;
  /** The row as shown, pending changes laid over it. */
  current(): RowProperties | undefined;
  /** The value button of a property, if drawn. */
  cell(id: string): HTMLElement | undefined;
  store(property: Property, value: PropertyValue | null): void;
  /** Add a property added one. */
  added(property: Property): void;
  /** The open field or popover closed. */
  closed(): void;
}

export interface Editors {
  /** Whether a field or popover is open, so redraws wait. */
  readonly open: boolean;
  /** Edits a value: ticks a checkbox, or opens its field or popover. */
  edit(property: Property, typed?: string): void;
  /** Opens Add a property under `anchor`. */
  add(anchor: HTMLElement): void;
  /** Closes what is open, saving typed text that can be kept. */
  close(): void;
}

/** What a value shows as text to edit: the stored text, or a number as is. */
function textOf(value: PropertyValue | undefined): string {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : '';
}

export function createEditors(context: EditorsContext): Editors {
  const { api, showError, cell, store } = context;
  let editing: TextEdit | undefined;
  let popover: OpenPopover | undefined;

  function editText(property: Property, text: string): void {
    const target = cell(property.id);
    if (!target) return;
    editing = editInPlace({
      cell: target,
      property,
      text,
      stored: () => context.current()?.values[property.id],
      save: (value) => store(property, value),
      dropped: (problem) =>
        showError(new Error(`${problem} ${property.name} kept its value.`)),
      closed: () => {
        editing = undefined;
        context.closed();
        cell(property.id)?.focus();
      },
    });
  }

  function openPanel(anchor: HTMLElement, panel: HTMLElement): void {
    anchor.setAttribute('aria-expanded', 'true');
    popover = openPopover(anchor, panel, () => {
      popover = undefined;
      anchor.setAttribute('aria-expanded', 'false');
      context.closed();
    });
  }

  function openChoices(property: Property, value: PropertyValue | undefined) {
    const anchor = cell(property.id);
    if (!anchor) return;
    const menu = createChoiceMenu({
      property,
      value,
      pick: (next) => store(property, next),
      create: (name) =>
        api
          .call('databases.addChoice', { propertyId: property.id, name })
          .catch((error: unknown) => {
            showError(error);
            throw error;
          }),
      done: () => popover?.close(true),
    });
    openPanel(anchor, menu.element);
    menu.focus();
  }

  function openDate(property: Property, value: DateValue | undefined): void {
    const anchor = cell(property.id);
    if (!anchor) return;
    const editor = createDateEditor({
      name: property.name,
      value,
      pick: (next) => store(property, next),
    });
    openPanel(anchor, editor.element);
    editor.focus();
  }

  return {
    get open() {
      return editing !== undefined || popover !== undefined;
    },
    edit(property, typed) {
      const row = context.current();
      if (!row || isSetByAriadne(property.type) || this.open) return;
      const value = valueOf(property, row);
      if (property.type === 'checkbox') {
        store(property, value === true ? null : true);
      } else if (TYPED.has(property.type)) {
        editText(property, typed ?? textOf(value));
      } else if (hasChoices(property.type)) {
        openChoices(property, value);
      } else {
        openDate(property, value as DateValue | undefined);
      }
    },
    add(anchor) {
      const databaseId = context.current()?.databaseId;
      if (!databaseId || this.open) return;
      const form = createAddPropertyForm({
        add: async (name, type, options) => {
          const added = await api.call('databases.addProperty', {
            databaseId,
            name,
            type,
            ...(Object.keys(options).length > 0 ? { options } : {}),
          });
          popover?.close();
          context.added(added);
        },
      });
      openPanel(anchor, form.element);
      form.focus();
    },
    close() {
      editing?.end(true);
      popover?.close();
    },
  };
}
