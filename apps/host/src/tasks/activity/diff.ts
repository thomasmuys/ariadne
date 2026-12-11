import type { TaskActivityChange } from '@ariadne/contracts';
import type { TaskSnapshot } from './snapshot.ts';

type Change<F extends TaskActivityChange['field']> = Extract<
  TaskActivityChange,
  { field: F }
>;
type ScalarField = 'title' | 'status' | 'priority' | 'dueDate' | 'kind';
type RefField = 'project' | 'sprint' | 'parent';

const SCALARS: readonly ScalarField[] = [
  'title',
  'status',
  'priority',
  'dueDate',
  'kind',
];
const REFS: readonly RefField[] = ['project', 'sprint', 'parent'];

/** The order fields show in within one entry. */
const ORDER: readonly TaskActivityChange['field'][] = [
  'title',
  'status',
  'repeatedAs',
  'kind',
  'project',
  'parent',
  'sprint',
  'priority',
  'dueDate',
  'repeat',
  'labels',
  'blockedBy',
  'blocks',
  'custom',
];

const sameJson = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
const sameId = (a: { id: string } | null, b: { id: string } | null) =>
  (a?.id ?? null) === (b?.id ?? null);

/** Items of `a` whose id is not in `b`. */
const without = <T extends { id: string }>(
  a: readonly T[],
  b: readonly { id: string }[],
): T[] => a.filter((item) => !b.some((other) => other.id === item.id));

/** What joined and left a set, or undefined when it is the same. */
function setDiff<T extends { id: string }>(
  before: readonly T[],
  after: readonly T[],
): { added: T[]; removed: T[] } | undefined {
  const added = without(after, before);
  const removed = without(before, after);
  return added.length > 0 || removed.length > 0
    ? { added, removed }
    : undefined;
}

/** The order changes show in; custom fields by name. */
export function inOrder(changes: TaskActivityChange[]): TaskActivityChange[] {
  const rank = (c: TaskActivityChange) => ORDER.indexOf(c.field);
  return changes.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.field === 'custom' && b.field === 'custom'
        ? a.custom.name.localeCompare(b.custom.name)
        : 0),
  );
}

function scalarChanges(
  before: TaskSnapshot,
  after: TaskSnapshot,
): TaskActivityChange[] {
  const changes: TaskActivityChange[] = SCALARS.filter(
    (field) => before[field] !== after[field],
  ).map(
    (field) =>
      ({ field, from: before[field], to: after[field] }) as Change<
        typeof field
      >,
  );
  if (!sameJson(before.repeat, after.repeat))
    changes.push({ field: 'repeat', from: before.repeat, to: after.repeat });
  return changes;
}

function refChanges(
  before: TaskSnapshot,
  after: TaskSnapshot,
): TaskActivityChange[] {
  const changes: TaskActivityChange[] = REFS.filter(
    (field) => !sameId(before[field], after[field]),
  ).map(
    (field) =>
      ({ field, from: before[field], to: after[field] }) as Change<
        typeof field
      >,
  );
  const labels = setDiff(before.labels, after.labels);
  if (labels) changes.push({ field: 'labels', ...labels });
  const blockedBy = setDiff(before.blockedBy, after.blockedBy);
  if (blockedBy) changes.push({ field: 'blockedBy', ...blockedBy });
  const blocks = setDiff(before.blocks, after.blocks);
  if (blocks) changes.push({ field: 'blocks', ...blocks });
  return changes;
}

function customChanges(
  before: TaskSnapshot,
  after: TaskSnapshot,
): TaskActivityChange[] {
  const fieldIds = new Set([...before.custom.keys(), ...after.custom.keys()]);
  return [...fieldIds].flatMap((id): TaskActivityChange[] => {
    const was = before.custom.get(id);
    const now = after.custom.get(id);
    const custom = (now ?? was)?.field;
    if (!custom || was?.text === now?.text) return [];
    return [
      {
        field: 'custom',
        custom,
        from: was?.text ?? null,
        to: now?.text ?? null,
      },
    ];
  });
}

/** What changed from `before` to `after`, one change per field. */
export function diffSnapshots(
  before: TaskSnapshot,
  after: TaskSnapshot,
): TaskActivityChange[] {
  return inOrder([
    ...scalarChanges(before, after),
    ...refChanges(before, after),
    ...customChanges(before, after),
  ]);
}

/**
 * Two changes to the same field, `later` after `earlier`, as one;
 * undefined when they cancel out.
 */
function mergeOne(
  earlier: TaskActivityChange,
  later: TaskActivityChange,
): TaskActivityChange | undefined {
  if ('added' in earlier && 'added' in later) {
    // From the set before `earlier` to the set after `later`.
    const added: { id: string }[] = [
      ...without<{ id: string }>(earlier.added, later.removed),
      ...without<{ id: string }>(later.added, earlier.removed),
    ];
    const removed: { id: string }[] = [
      ...without<{ id: string }>(earlier.removed, later.added),
      ...without<{ id: string }>(later.removed, earlier.added),
    ];
    if (added.length === 0 && removed.length === 0) return undefined;
    return { ...later, added, removed } as TaskActivityChange;
  }
  if ('from' in earlier && 'to' in later) {
    const merged = { ...later, from: earlier.from } as TaskActivityChange;
    return 'from' in merged &&
      sameJson(sameKey(merged.from), sameKey(merged.to))
      ? undefined
      : merged;
  }
  return later;
}

/** A value as compared: references by id. */
const sameKey = (value: unknown): unknown =>
  value !== null && typeof value === 'object' && 'id' in value
    ? value.id
    : value;

/** The change a custom field change or any other belongs with. */
const slot = (change: TaskActivityChange) =>
  change.field === 'custom' ? `custom:${change.custom.id}` : change.field;

/**
 * `earlier` then `later` as one entry's changes: each field from where it
 * was before both to where it ended, leaving out fields that came back.
 */
export function mergeChanges(
  earlier: readonly TaskActivityChange[],
  later: readonly TaskActivityChange[],
): TaskActivityChange[] {
  const merged = new Map(earlier.map((c) => [slot(c), c]));
  for (const change of later) {
    const key = slot(change);
    const before = merged.get(key);
    const result = before ? mergeOne(before, change) : change;
    if (result) merged.set(key, result);
    else merged.delete(key);
  }
  return inOrder([...merged.values()]);
}
