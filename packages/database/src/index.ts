/*
 * The pure rules of databases (epic #882, #995), shared by the host and
 * the app so both filter, sort and total rows alike: no DOM, no Node.
 */
export { calculate, calculationsFor } from './calculate.ts';
export { localDay, today } from './dates.ts';
export { asRead, fieldOf, valueOf, type Field } from './fields.ts';
export {
  canGroupBy,
  defaultGroupBy,
  canMoveBetween,
  groupKeysOf,
  groupRows,
  NO_GROUP,
  valueForGroup,
  type RowGroup,
} from './groups.ts';
export { filterProblem, operatorsFor } from './operators.ts';
export { queryRows, type RowSource } from './query.ts';
export {
  canBeRolledUp,
  canRollUp,
  rollUp,
  rollupFunctionsFor,
  rollupResult,
} from './rollup.ts';
export {
  canDateBy,
  canReschedule,
  daysBetween,
  defaultDateBy,
  movedDate,
  resizedDate,
  spanOf,
  type DaySpan,
} from './spans.ts';
