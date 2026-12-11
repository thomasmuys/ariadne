import { z } from 'zod';

/**
 * Most rows one list change event names. A bigger change names none, and
 * clients load the whole list again.
 */
export const MAX_CHANGED_ROWS = 100;

/**
 * What a list change event carries (`pages.changed`, `tasks.changed`): the
 * rows the change touched, so clients apply it instead of loading the whole
 * list again (epic #651), and the list's version, so they can tell when they
 * missed one. Sent to every client, the one that made the change too.
 */
export function listChange<Row extends z.ZodType, Id extends z.ZodType>(
  row: Row,
  id: Id,
) {
  return z.object({
    /**
     * Counts the list's changes since the host started. Each event's is one
     * more than the last one's; any other number means a change was missed
     * (or the host restarted), so the whole list must be loaded again.
     */
    version: z.number().int().nonnegative(),
    /**
     * The rows the change touched. Missing when it touched more than
     * `MAX_CHANGED_ROWS` of them or more than rows (labels, sprints, custom
     * fields): load the whole list again.
     */
    rows: z
      .object({
        /** Rows added or changed, as they are now. */
        changed: z.array(row).max(MAX_CHANGED_ROWS),
        /** Ids of rows that left the list: moved to the trash or deleted. */
        removed: z.array(id).max(MAX_CHANGED_ROWS),
      })
      .optional(),
    /** The trash changed too: something went in, came back or was deleted. */
    trash: z.boolean(),
  });
}

/** The rows one or more list changes touched. */
export interface ListRows<Row> {
  changed: Row[];
  removed: string[];
}

/** What a list change event carries, for rows of type `Row`. */
export interface ListChange<Row> {
  version: number;
  rows?: ListRows<Row> | undefined;
  trash: boolean;
}
