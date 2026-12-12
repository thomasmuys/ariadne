import {
  hasChoices,
  isLinkType,
  isSetByAriadne,
  type DateValue,
  type PropertyChoice,
  type Property,
  type PropertyValue,
  type RowProperties,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { createAddPropertyForm } from './add-property.ts';
import { createChoiceMenu } from './choice-menu.ts';
import { createDateEditor } from './date-editor.ts';
import { createLinkMenu } from './link-menu.ts';
import { openLink } from './link-names.ts';
import { openPopover, type OpenPopover } from './popover.ts';
import type { MenuFocus, PropertyMenu } from './property-menu.ts';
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
  /** The row page shown, if any. */
  rowId(): string | undefined;
  /** The value button of a property, if drawn. */
  cell(id: string): HTMLElement | undefined;
  /** Stores a value on row `forRow`, the row the editor opened on. */
  store(property: Property, value: PropertyValue | null, forRow: string): void;
  /** Add a property added one; `focus` its value if the form was open. */
  added(property: Property, focus: boolean): void;
  /** The open field or popover closed. */
  closed(): void;
  /**
   * What adds an option to `property` by name in place of the database's
   * own (a task's label, #1172): null where its options are fixed,
   * undefined for the database's own.
   */
  choiceMaker?:
    | ((
        property: Property,
      ) => ((name: string) => Promise<PropertyChoice>) | null | undefined)
    | undefined;
}

/** Makes a property's menu; `done` closes it, the keyboard on the value. */
type MakeMenu = (done: () => void) => PropertyMenu;

export interface Editors {
  /** Whether a field or popover is open, so redraws wait. */
  readonly open: boolean;
  /** Edits a value: ticks a checkbox, or opens its field or popover. */
  edit(property: Property, typed?: string): void;
  /** Opens Add a property under `anchor`. */
  add(anchor: HTMLElement): void;
  /**
   * Opens a property's menu under its value, made by `make` with what
   * closes it, the keyboard starting at `focus`.
   */
  menu(property: Property, make: MakeMenu, focus: MenuFocus): void;
  /** Closes what is open, saving typed text that can be kept. */
  close(): void;
}

/** What a value shows as text to edit: the stored text, or a number as is. */
function textOf(value: PropertyValue | undefined): string {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : '';
}

/** Adds an option by name, saying why if the host refuses. */
async function addChoice(
  { api, showError }: EditorsContext,
  propertyId: string,
  name: string,
): Promise<PropertyChoice> {
  try {
    return await api.call('databases.addChoice', { propertyId, name });
  } catch (error) {
    showError(error);
    throw error;
  }
}

/**
 * A popover's handle, before it opens: callbacks made with the panel can
 * then act on this popover only, never on one opened after it.
 */
function later(): {
  set(popover: OpenPopover): void;
  readonly closed: boolean;
  close(focusAnchor?: boolean): void;
} {
  let mine: OpenPopover | undefined;
  return {
    set: (popover) => {
      mine = popover;
    },
    get closed() {
      return mine?.closed ?? false;
    },
    close: (focusAnchor) => mine?.close(focusAnchor),
  };
}

/** Add a property's form; its answer acts on its own popover only. */
function addForm(
  { api, added, current, showError }: EditorsContext,
  databaseId: string,
  panel: ReturnType<typeof later>,
) {
  return createAddPropertyForm({
    databaseId,
    own: () => current()?.properties ?? [],
    related: (id) => api.call('databases.properties', { id }),
    showError,
    add: async (name, type, options, linked) => {
      const property = await api.call('databases.addProperty', {
        databaseId,
        name,
        type,
        ...(Object.keys(options).length > 0 ? { options } : {}),
        ...linked,
      });
      // Closed meanwhile: the change event shows it, the focus stays.
      const focus = !panel.closed;
      panel.close();
      added(property, focus);
    },
  });
}

type Panel = ReturnType<typeof later>;

/** A menu that opens on a value: what it shows, and what closing it ends. */
interface Menu {
  readonly element: HTMLElement;
  focus(): void;
  close?(): void;
}

/** Where a menu stores: on `forRow`, while its own `panel` is open. */
interface MenuPlace {
  property: Property;
  value: PropertyValue | undefined;
  forRow: string;
  panel: Panel;
}

/** What makes an option of `property` by name, if one can be made. */
function choiceMaker(context: EditorsContext, property: Property) {
  const own = context.choiceMaker?.(property);
  if (own !== undefined) return own ?? undefined;
  return (name: string) => addChoice(context, property.id, name);
}

/** The option menu of a select, multi-select or status. */
function choiceMenu(
  context: EditorsContext,
  { property, value, forRow, panel }: MenuPlace,
): Menu {
  return createChoiceMenu({
    property,
    value,
    pick: (next) => {
      if (!panel.closed) context.store(property, next, forRow);
    },
    create: choiceMaker(context, property),
    done: () => panel.close(true),
  });
}

/** The menu of a relation's links or a person property's people (#1139). */
function linkMenu(
  context: EditorsContext,
  { property, value, forRow, panel }: MenuPlace,
): Menu {
  return createLinkMenu({
    property,
    value,
    pick: (next) => {
      if (!panel.closed) context.store(property, next, forRow);
    },
    people: (search) => context.api.call('databases.people', { search }),
    open: (kind, id) => {
      panel.close();
      openLink(kind, id);
    },
    showError: context.showError,
  });
}

export function createEditors(context: EditorsContext): Editors {
  const { showError, cell, store } = context;
  let editing: TextEdit | undefined;
  let popover: OpenPopover | undefined;

  function editText(property: Property, text: string, forRow: string): void {
    const target = cell(property.id);
    if (!target) return;
    editing = editInPlace({
      cell: target,
      property,
      text,
      stored: () => context.current()?.values[property.id],
      save: (value) => store(property, value, forRow),
      dropped: (problem) =>
        showError(new Error(`${problem} ${property.name} kept its value.`)),
      closed: (byKey) => {
        editing = undefined;
        context.closed();
        // Only Enter or Escape: a click elsewhere keeps its own focus.
        if (byKey) cell(property.id)?.focus();
      },
    });
  }

  /** Opens `panel` under `anchor`, as the one popover open. */
  function openPanel(
    anchor: HTMLElement,
    panel: HTMLElement,
    closing?: () => void,
  ): OpenPopover {
    anchor.setAttribute('aria-expanded', 'true');
    const mine = openPopover(anchor, panel, () => {
      closing?.();
      if (popover === mine) popover = undefined;
      anchor.setAttribute('aria-expanded', 'false');
      context.closed();
    });
    popover = mine;
    return mine;
  }

  /**
   * Opens the menu `make` builds under the value of `property`. A menu's
   * answer that comes after it closed (Escape, another row) stores
   * nothing and closes nothing else.
   */
  function openMenu(property: Property, make: (panel: Panel) => Menu): void {
    const anchor = cell(property.id);
    if (!anchor) return;
    const panel = later();
    const menu = make(panel);
    panel.set(openPanel(anchor, menu.element, menu.close));
    menu.focus();
  }

  function openDate(
    property: Property,
    value: DateValue | undefined,
    forRow: string,
  ): void {
    const anchor = cell(property.id);
    if (!anchor) return;
    const editor = createDateEditor({
      name: property.name,
      value,
      pick: (next) => store(property, next, forRow),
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
      const forRow = context.rowId();
      if (!row || !forRow || isSetByAriadne(property.type) || this.open) {
        return;
      }
      const value = valueOf(property, row);
      if (property.type === 'checkbox') {
        store(property, value === true ? null : true, forRow);
      } else if (TYPED.has(property.type)) {
        editText(property, typed ?? textOf(value), forRow);
      } else if (hasChoices(property.type)) {
        openMenu(property, (panel) =>
          choiceMenu(context, { property, value, forRow, panel }),
        );
      } else if (isLinkType(property.type)) {
        openMenu(property, (panel) =>
          linkMenu(context, { property, value, forRow, panel }),
        );
      } else {
        openDate(property, value as DateValue | undefined, forRow);
      }
    },
    add(anchor) {
      const databaseId = context.current()?.databaseId;
      if (!databaseId || this.open) return;
      const panel = later();
      const form = addForm(context, databaseId, panel);
      panel.set(openPanel(anchor, form.element, () => form.close()));
      form.focus();
    },
    menu(property, make, focus) {
      const anchor = cell(property.id);
      if (!anchor || this.open) return;
      const panel = later();
      const menu = make(() => panel.close(true));
      // A name typed and not saved yet is kept however the menu closes.
      panel.set(openPanel(anchor, menu.element, () => menu.close()));
      menu.focus(focus);
    },
    close() {
      editing?.end(true);
      popover?.close();
    },
  };
}
