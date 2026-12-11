import type {
  Property,
  PropertyValue,
  RowProperties,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { latestAnswer } from '../latest-answer.ts';
import { withPending } from './property-state.ts';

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
}

export function createRowSource({
  api,
  showError,
  changed,
}: RowSourceOptions): RowSource {
  let rowId: string | undefined;
  let row: RowProperties | undefined;
  /** Values still on their way to the host, by property. */
  const pending = new Map<string, PropertyValue | null>();
  const loads = latestAnswer();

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

  api.onHostEvent((event) => {
    if (event.event !== 'databases.changed' || !rowId) return;
    const { databaseId, rows } = event.data;
    if (databaseId !== row?.databaseId) return;
    if (rows === null || rows.includes(rowId)) void load();
  });

  return {
    current: () => (row ? withPending(row, pending) : undefined),
    follow(id) {
      rowId = id;
      row = undefined;
      pending.clear();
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
    added(property) {
      if (row?.databaseId !== property.databaseId) return;
      if (row.properties.some((p) => p.id === property.id)) return;
      row = { ...row, properties: [...row.properties, property] };
      changed();
    },
  };
}
