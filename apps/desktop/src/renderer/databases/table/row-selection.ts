import {
  isSetByAriadne,
  MAX_BULK_ROWS,
  type Property,
  type DatabaseRow,
  type PropertyValue,
} from '@ariadne/contracts';
import { forgetTrashed } from '../../page-tree/trash-page.ts';
import { plural } from '../../plural.ts';
import type { Shell } from '../../shell.ts';
import {
  clicked,
  kept,
  nextShown,
  NOTHING,
  type ClickKeys,
  type Selected,
} from '../../task-selection/task-selection.ts';
import { didAction } from '../../tips/actions.ts';
import { createEditors, type Editors } from '../property-editors.ts';
import { el } from '../../dom.ts';
import { createRowBulkBar, type RowBulkBar } from './bulk-bar.ts';
import type { SelectKeyAction } from './table-keys.ts';
import type { TableRows } from './table-rows.ts';

/*
 * Picking many rows of a database's table and changing them all at once
 * (#998), as tasks are picked (`task-selection`): a box, Ctrl-click and
 * Shift-click, Shift+Space or X, Shift with Up or Down, and Ctrl+A; then
 * the bar sets a property with its own editor, duplicates or deletes, each
 * in one host call that Undo (or Ctrl+Z) takes back.
 */

export interface RowSelectionOptions {
  shell: Shell;
  rows: TableRows;
  databaseId(): string | undefined;
  /** The rows the view shows, in its order. */
  order(): string[];
  connected(): boolean;
  /** The selection changed: draw the table again. */
  changed(): void;
  /** Rows changed or added here: keep them in sight whatever the filter. */
  pin(ids: readonly string[]): void;
  /** Rows went: the keyboard goes to row `id`, or wherever the table says. */
  focusRow(id: string | undefined): void;
}

/** What takes the last change back, and what it is called. */
interface Undo {
  name: string;
  run(): Promise<void>;
}

/** One property set on many rows, maybe in several picks of one editor. */
interface SetRecord {
  property: Property;
  value: PropertyValue | null;
  /** Each row's value before the first pick, by row. */
  before: Map<string, PropertyValue | null>;
}

/** A value equal on every one of `rows`, or undefined when they differ. */
function common(
  rows: readonly DatabaseRow[],
  id: string,
): PropertyValue | undefined {
  const [first, ...rest] = rows.map((row) => row.values[id]);
  const key = JSON.stringify(first ?? null);
  return rest.every((value) => JSON.stringify(value ?? null) === key)
    ? first
    : undefined;
}

export class RowSelection {
  #options: RowSelectionOptions;
  #state: Selected = NOTHING;
  /** The selection before Shift+Up or Down began adding to it. */
  #base: ReadonlySet<string> | undefined;
  #bar: RowBulkBar;
  /** Tells screen readers what a change to selected rows did. */
  #announcer = el('p', { className: 'visually-hidden' });
  #editors: Editors;
  #undo: Undo | undefined;
  /** A change, delete or undo on its way; the bar waits for it. */
  #busy = false;
  /** An editor's picks, sent one after another. */
  #picks: Promise<void> = Promise.resolve();
  /** Picks of the open editor, which one Undo takes back together. */
  #session: SetRecord | undefined;
  /** Counts databases shown: work that began on an earlier one stops. */
  #shown = 0;

  constructor(options: RowSelectionOptions) {
    this.#options = options;
    this.#bar = createRowBulkBar(
      {
        set: (property) => this.#edit(property),
        duplicate: () => this.duplicate(),
        delete: () => this.delete(),
        undo: () => this.undo(),
        clear: () => this.clear(),
      },
      () => options.rows.properties().filter((p) => !isSetByAriadne(p.type)),
    );
    this.#editors = this.#makeEditors();
    this.#announcer.setAttribute('aria-live', 'polite');
  }

  /** The bar and what tells screen readers, to go under the table. */
  get elements(): HTMLElement[] {
    return [this.#bar.element, this.#announcer];
  }

  /** Runs a selection key on row `id`. */
  act(id: string, action: SelectKeyAction): void {
    switch (action.kind) {
      case 'select':
        return this.toggle(id);
      case 'selectTo': {
        // Shift+Up or Down: on to that row, selecting on the way.
        const to = this.#options.order()[action.to.row];
        if (!to) return;
        this.extend(id, to);
        return this.#options.focusRow(to);
      }
      case 'selectAll':
        return this.selectAll();
      case 'clearSelection':
        return this.clear();
      case 'undo':
        return this.undo();
    }
  }

  /** The bar that changes the selected rows; shown while any are. */
  get bar(): HTMLElement {
    return this.#bar.element;
  }

  get ids(): ReadonlySet<string> {
    return this.#state.ids;
  }

  /** Whether the last change can be undone. */
  get canUndo(): boolean {
    return this.#undo !== undefined;
  }

  /** Whether the bar's editor is open. */
  get editing(): boolean {
    return this.#editors.open;
  }

  /** A click on row `id`'s box, or on a cell with Ctrl or Shift. */
  click(id: string, keys: ClickKeys): void {
    this.#select(clicked(this.#state, this.#options.order(), id, keys));
  }

  /** Shift+Space or X on row `id`: selects it, or unselects it. */
  toggle(id: string): void {
    this.click(id, { toggle: true, range: false });
  }

  /**
   * Shift+Up or Down from row `from` to row `to`: every row from where it
   * began to `to` is selected, besides what was before it began.
   */
  extend(from: string, to: string): void {
    const order = this.#options.order();
    let state = this.#state;
    if (!this.#base || !state.anchor) {
      const base = new Set(state.ids);
      base.delete(from);
      this.#base = base;
      state = { ids: base, anchor: from };
    }
    const ranged = clicked(
      { ids: this.#base, anchor: state.anchor },
      order,
      to,
      { toggle: false, range: true },
    );
    this.#select(ranged, true);
  }

  /** Every row shown, as many as one change takes. */
  selectAll(): void {
    const order = this.#options.order();
    const taken = order.slice(0, MAX_BULK_ROWS);
    this.#select({ ids: new Set(taken), anchor: undefined });
    this.#announce(
      taken.length < order.length
        ? `The first ${plural(taken.length, 'row')} selected: change the rest after them.`
        : `${plural(taken.length, 'row')} selected.`,
    );
  }

  clear(): void {
    if (this.#state.ids.size === 0) return;
    // The bar hides: the keyboard goes back to the rows.
    if (this.#bar.element.contains(document.activeElement)) {
      this.#options.focusRow(this.#state.anchor ?? this.#selectedInOrder()[0]);
    }
    this.#select(NOTHING);
    this.#announce('Selection cleared.');
  }

  /** Keeps only the rows still shown selected, and draws the bar. */
  render(): void {
    const next = kept(this.#state, this.#options.order());
    if (next !== this.#state) this.#setState(next);
    this.#drawBar();
  }

  /** Closes the bar's editor, keeping what was typed. */
  close(): void {
    this.#editors.close();
  }

  /** Leaves the database: nothing selected, nothing to undo. */
  reset(): void {
    this.#shown += 1;
    this.close();
    this.#setState(NOTHING);
    this.#undo = undefined;
    this.#drawBar();
  }

  /** Opens Set property's menu of properties, as its button does. */
  openSet(): void {
    this.#bar.setButton.click();
  }

  /** Copies every selected row, each right after itself. */
  duplicate(): void {
    this.#run(async () => {
      const databaseId = this.#options.databaseId();
      const ids = this.#selectedInOrder();
      if (!databaseId || ids.length === 0) return;
      const { shell } = this.#options;
      const shown = this.#shown;
      if (!(await shell.saveAll())) throw new Error(SAVE_FIRST);
      const { created } = await shell.api.call('databases.duplicateRows', {
        databaseId,
        ids,
      });
      if (shown !== this.#shown) return;
      this.#options.pin(created);
      await shell.refresh();
      this.#done(`Duplicated ${plural(ids.length, 'row')}.`, {
        name: `Undo duplicating ${plural(ids.length, 'row')}`,
        run: async () => {
          await shell.api.call('databases.trashRows', {
            databaseId,
            ids: created,
          });
          await shell.refresh();
        },
      });
    });
  }

  /** Moves every selected row to the trash; Undo puts them back. */
  delete(): void {
    this.#run(async () => {
      const databaseId = this.#options.databaseId();
      const ids = this.#selectedInOrder();
      if (!databaseId || ids.length === 0) return;
      const { shell } = this.#options;
      const next = nextShown(this.#options.order(), this.#state.ids);
      const hadBar = this.#bar.element.contains(document.activeElement);
      const shown = this.#shown;
      if (!(await shell.saveAll())) throw new Error(SAVE_FIRST);
      const { deleted } = await shell.api.call('databases.trashRows', {
        databaseId,
        ids,
      });
      await forgetTrashed(shell, deleted);
      if (shown !== this.#shown) return;
      this.#setState(NOTHING);
      await shell.refresh();
      // The bar or the focused row went: the keyboard goes to the next one.
      const on = document.activeElement;
      if (hadBar || !on || on === document.body) this.#options.focusRow(next);
      this.#done(`Moved ${plural(ids.length, 'row')} to the trash.`, {
        name: `Undo deleting ${plural(ids.length, 'row')}`,
        run: async () => {
          await shell.api.call('databases.restoreRows', { databaseId, ids });
          await shell.refresh();
        },
      });
    });
  }

  /** Takes the last change back, if there is one. */
  undo(): void {
    const undo = this.#undo;
    if (!undo) return;
    this.#run(async () => {
      this.#undo = undefined;
      this.#session = undefined;
      await undo.run();
      this.#announce('Change undone.');
    });
  }

  #announce(text: string): void {
    this.#announcer.textContent = text;
  }

  #select(next: Selected, extending = false): void {
    if (!extending) this.#base = undefined;
    if (next.ids.size > 1) didAction('database-rows-selected');
    this.#setState(next);
    this.#options.changed();
  }

  #setState(next: Selected): void {
    this.#state = next;
    if (next.ids.size === 0) this.#base = undefined;
  }

  #selectedInOrder(): string[] {
    const ids = this.#state.ids;
    return this.#options.order().filter((id) => ids.has(id));
  }

  #drawBar(): void {
    this.#bar.draw({
      count: this.#state.ids.size,
      busy: this.#busy,
      canUndo: this.#undo !== undefined,
      connected: this.#options.connected(),
    });
  }

  /** Runs `work` with the bar waiting, one change at a time. */
  #run(work: () => Promise<void>): void {
    if (this.#busy || !this.#options.connected()) return;
    this.#busy = true;
    this.#drawBar();
    this.#options.shell.run(
      work().finally(() => {
        this.#busy = false;
        this.#drawBar();
      }),
    );
  }

  /** Says what a change did, with Undo on the notice and the bar. */
  #done(text: string, undo: Undo): void {
    this.#undo = undo;
    this.#options.shell.showNotice(text, {
      label: 'Undo',
      name: undo.name,
      // The notice's Undo takes back its own change, whatever came since.
      run: () =>
        this.#undo === undo ? this.undo() : this.#options.shell.run(undo.run()),
    });
  }

  /** Sets `property` to `value` on every selected row: one editor's pick. */
  #store(property: Property, value: PropertyValue | null): void {
    const databaseId = this.#options.databaseId();
    const ids = this.#selectedInOrder();
    if (!databaseId || ids.length === 0) return;
    const session =
      this.#session?.property.id === property.id
        ? this.#session
        : { property, value, before: new Map<string, PropertyValue | null>() };
    this.#session = session;
    this.#options.pin(ids);
    // Every pick counts, even one made while the last is on its way.
    this.#busy = true;
    this.#drawBar();
    const shown = this.#shown;
    const pick = this.#picks.then(async () => {
      if (shown !== this.#shown) return;
      const answer = await this.#options.rows.storeMany(ids, property, value);
      if (!answer || shown !== this.#shown) return;
      session.value = value;
      for (const { rowId, value: was } of answer.before) {
        if (!session.before.has(rowId)) session.before.set(rowId, was);
      }
      const { shell } = this.#options;
      this.#done(`${property.name} set on ${plural(ids.length, 'row')}.`, {
        name: `Undo setting ${property.name}`,
        run: () =>
          shell.api
            .call('databases.undoSetMany', {
              databaseId,
              propertyId: property.id,
              value: session.value,
              before: [...session.before].map(([rowId, value]) => ({
                rowId,
                value,
              })),
            })
            .then(() => undefined),
      });
    });
    const picks = (this.#picks = pick.finally(() => {
      if (this.#picks !== picks) return;
      this.#busy = false;
      this.#drawBar();
    }));
    this.#options.shell.run(picks);
  }

  #edit(property: Property): void {
    if (this.#busy || !this.#options.connected()) return;
    this.#session = undefined;
    this.#editors.edit(property);
  }

  /**
   * The property block's editors, opened from Set a property for every
   * selected row: a checkbox ticks them all (or unticks them when all are
   * ticked), a text is typed into the bar, options and dates open their
   * menu, showing the value the rows share, if they share one.
   */
  #makeEditors(): Editors {
    const { rows, shell } = this.#options;
    return createEditors({
      api: shell.api,
      showError: (error) => shell.showError(error),
      current: () => {
        const ids = this.#state.ids;
        const selected = rows.rows().filter((row) => ids.has(row.id));
        const first = selected[0] && rows.row(selected[0].id);
        if (!first) return undefined;
        const values = Object.fromEntries(
          first.properties.flatMap((p) => {
            const value = common(selected, p.id);
            return value === undefined ? [] : [[p.id, value]];
          }),
        );
        return { ...first, values };
      },
      rowId: () => (this.#state.ids.size > 0 ? SELECTED : undefined),
      cell: () => this.#bar.setButton,
      store: (property, value) => this.#store(property, value),
      added: () => undefined,
      closed: () => {
        this.#session = undefined;
        this.#drawBar();
      },
    });
  }
}

/** What the editors call the rows they change: every one selected. */
const SELECTED = 'selected';

const SAVE_FIRST = 'Could not save the rows; try again in a moment.';
