import type { TasksContext } from './tasks-context.ts';

/*
 * Which of the list's groups are folded (#820), kept per saved view (or the
 * project's own settings) and grouping. Kept apart from the view's settings,
 * so folding a group never marks a saved view as edited.
 */

export const FOLDED_KEY = 'ariadne.tasks.folded';

/** Most places folds are kept for, and most folded groups in each. */
const MAX_PLACES = 300;
const MAX_FOLDED = 200;

/** The place folds are kept for: the view shown and its grouping. */
function placeOf(context: TasksContext): string {
  const view =
    context.savedView === undefined
      ? `own:${context.project ?? '*'}`
      : `view:${context.savedView}`;
  return `${view}|${context.filters.listGroup}`;
}

let read: { raw: string | null; places: Map<string, string[]> } | undefined;

/** Every place's folded groups, read once per change of what is stored. */
function stored(context: TasksContext): Map<string, string[]> {
  let raw: string | null = null;
  try {
    raw = context.storage.getItem(FOLDED_KEY);
  } catch {
    // Storage unavailable: nothing is folded.
  }
  if (read?.raw === raw) return read.places;
  const places = new Map<string, string[]>();
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    if (typeof parsed === 'object' && parsed !== null) {
      for (const [place, keys] of Object.entries(parsed).slice(0, MAX_PLACES)) {
        if (!Array.isArray(keys)) continue;
        places.set(
          place,
          keys
            .filter((key): key is string => typeof key === 'string')
            .slice(0, MAX_FOLDED),
        );
      }
    }
  } catch {
    // Unreadable: nothing is folded.
  }
  read = { raw, places };
  return places;
}

/** The groups folded in the view shown, by key. */
export function foldedGroups(context: TasksContext): ReadonlySet<string> {
  return new Set(stored(context).get(placeOf(context)) ?? []);
}

/** Folds or unfolds the groups `keys` in the view shown, and keeps it. */
export function setFolded(
  context: TasksContext,
  keys: readonly string[],
  folded: boolean,
): void {
  const places = new Map(stored(context));
  const place = placeOf(context);
  const now = new Set(places.get(place) ?? []);
  for (const key of keys) {
    if (folded) now.add(key);
    else now.delete(key);
  }
  // The place goes to the end, so the oldest are dropped first.
  places.delete(place);
  if (now.size > 0) places.set(place, [...now].slice(-MAX_FOLDED));
  const kept = [...places].slice(-MAX_PLACES);
  try {
    context.storage.setItem(
      FOLDED_KEY,
      JSON.stringify(Object.fromEntries(kept)),
    );
  } catch {
    // Not remembered, but the group still folds until the next start.
    read = { raw: read?.raw ?? null, places: new Map(kept) };
  }
}
