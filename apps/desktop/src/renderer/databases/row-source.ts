import type {
  Property,
  PropertyValue,
  RowProperties,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { latestAnswer } from '../latest-answer.ts';
import { withPending } from './property-state.ts';
import { redrawOnLinkNames } from './link-names.ts';

/*
 * One row page's properties as the host has them, kept current (#933): a
 * load per row, newest answer only, every `databases.changed` about it, and
 * values being sent shown at once and put back if the host refuses them.
 */

export interface RowSourceOptions {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  showError(error: unknown): void;
  /** The row or its values changed: draw again. */
  changed(): void;
  /** Stops listening outside the block once it aborts (its table gone). */
  signal?: AbortSignal | undefined;
}

export interface RowSource {
  /** The row as shown: the host's answer with values on their way over it. */
  current(): RowProperties | undefined;
  /** Follows row page `id` (undefined for none), loading it anew. */
  follow(id: string | undefined): void;
  /** Loads the followed row again. */
  reload(): void;
  /** The row page followed, if any. */
  rowId(): string | undefined;
  /**
   * Stores a value on row `forRow` (the followed row unless named); null
   * takes it off. A value for a row no longer followed is sent as is.
   */
  store(property: Property, value: PropertyValue | null, forRow?: string): void;
  /** Shows a property just added, before the host's change arrives. */
  added(property: Property): void;
  /**
   * Moves a property to place `to` among all the row's properties at once,
   * and on the host; the order holds over loads until the host answers.
   */
  move(propertyId: string, to: number): void;
}

/** A row's values as `rowSource` follows them, redrawn when chips' names change. */
export function createRowSource(options: RowSourceOptions): RowSource {
  const source = rowSource(options);
  redrawOnLinkNames(
    () => source.current() && options.changed(),
    options.signal,
  );
  return source;
}

/** `properties` in the order `ids` gives, any others after. */
function inOrder(properties: Property[], ids: readonly string[]): Property[] {
  const at = new Map(ids.map((id, index) => [id, index]));
  const place = (p: Property) => at.get(p.id) ?? ids.length;
  return [...properties].sort((a, b) => place(a) - place(b));
}

function rowSource({
  api,
  showError,
  changed,
  signal,
}: RowSourceOptions): RowSource {
  let rowId: string | undefined;
  let row: RowProperties | undefined;
  /** Values still on their way to the host, by property. */
  const pending = new Map<string, PropertyValue | null>();
  const loads = latestAnswer();
  /** The order moves still on their way give, and how many are. */
  let order: string[] | undefined;
  // One count per row followed, so a move answered after the row changed
  // counts down its own row's moves only.
  let moving = { count: 0 };

  async function load(): Promise<void> {
    const id = rowId;
    if (!id) return;
    const asked = loads.ask();
    try {
      const answer = await api.call('databases.row', { id });
      if (asked.stale()) return;
      row = answer ?? undefined;
      changed();
    } catch (error) {
      if (!asked.stale()) showError(error);
    }
  }

  const stop = api.onHostEvent((event) => {
    if (event.event !== 'databases.changed' || !rowId) return;
    const { databaseId, rows } = event.data;
    if (databaseId !== row?.databaseId) return;
    if (rows === null || rows.includes(rowId)) void load();
  });
  signal?.addEventListener('abort', stop);

  function current(): RowProperties | undefined {
    if (!row) return undefined;
    const shown = withPending(row, pending);
    return order
      ? { ...shown, properties: inOrder(shown.properties, order) }
      : shown;
  }

  return {
    current,
    follow(id) {
      rowId = id;
      row = undefined;
      pending.clear();
      order = undefined;
      moving = { count: 0 };
      loads.drop();
      void load();
    },
    reload: () => void load(),
    rowId: () => rowId,
    store(property, value, forRow = rowId) {
      const id = forRow;
      if (!id) return;
      if (id !== rowId) {
        // Undo for a row left meanwhile: its page shows the change on open.
        api
          .call('databases.setValue', {
            rowId: id,
            propertyId: property.id,
            value,
          })
          .catch(showError);
        return;
      }
      pending.set(property.id, value);
      loads.drop();
      changed();
      const settle = () => {
        if (pending.get(property.id) === value) pending.delete(property.id);
      };
      api
        .call('databases.setValue', {
          rowId: id,
          propertyId: property.id,
          value,
        })
        .then((answer) => {
          settle();
          if (id !== rowId) return;
          row = answer;
          changed();
        })
        .catch((error: unknown) => {
          settle();
          changed();
          showError(error);
          void load();
        });
    },
    move(propertyId, to) {
      const shown = current();
      if (!shown) return;
      const ids = shown.properties.map((p) => p.id);
      const from = ids.indexOf(propertyId);
      if (from < 0 || from === to) return;
      ids.splice(from, 1);
      ids.splice(to, 0, propertyId);
      order = ids;
      const mine = moving;
      mine.count += 1;
      changed();
      api
        .call('databases.moveProperty', { propertyId, to })
        .catch(showError)
        .finally(() => {
          mine.count -= 1;
          if (mine !== moving || mine.count > 0) return;
          // The last move is in: the host's order counts again.
          order = undefined;
          void load();
        });
    },
    added(property) {
      if (row?.databaseId !== property.databaseId) return;
      if (row.properties.some((p) => p.id === property.id)) return;
      row = { ...row, properties: [...row.properties, property] };
      changed();
    },
  };
}
