import {
  PROPERTY_TYPE_NAMES,
  tasksCanHave,
  type PropertyType,
} from '@ariadne/contracts';
import { PageError } from '../page-rows.ts';

/**
 * Refuses a property tasks can't have yet (#1162): a type they don't hold,
 * or a relation that shows its links back on the other side (#1166).
 */
export function requireTaskType(type: PropertyType, twoWay = false): void {
  if (!tasksCanHave(type)) {
    throw new PageError(
      `Tasks can't have a ${PROPERTY_TYPE_NAMES[type]} property yet.`,
    );
  }
  if (twoWay) {
    throw new PageError(
      "Tasks link to a database's rows one way for now: the rows don't show them back.",
    );
  }
}
