import type { TipAction } from './actions.ts';
import type { Tip } from './registry.ts';

/** How often tips may show: Settings > Tips. */
export type TipFrequency = 'normal' | 'less' | 'off';
export const TIP_FREQUENCIES = ['normal', 'less', 'off'] as const;

/** What the coach remembers, kept in the window's storage. */
export interface TipState {
  frequency: TipFrequency;
  /** How often each action happened. */
  counts: Record<string, number>;
  /** Tips whose suggestion the user already follows. */
  learned: string[];
  /** Tips already shown: each shows once. */
  seen: string[];
  /** When the last tip showed, in ms since 1970. */
  lastShown?: number;
}

export const EMPTY_STATE: TipState = {
  frequency: 'normal',
  counts: {},
  learned: [],
  seen: [],
};

const DAY = 24 * 60 * 60 * 1000;
/** The least time between two tips. */
const GAPS: Record<Exclude<TipFrequency, 'off'>, number> = {
  normal: DAY,
  less: 7 * DAY,
};

/** Where a tip stands, for Settings > Tips. */
export type TipStatus = 'learned' | 'seen' | 'new';

export function tipStatus(state: TipState, tip: Tip): TipStatus {
  if (state.learned.includes(tip.id)) return 'learned';
  return state.seen.includes(tip.id) ? 'seen' : 'new';
}

/**
 * Counts `action`, and marks learned every tip it shows the user knows.
 * Returns the new state and the tips learned just now.
 */
export function recordAction(
  state: TipState,
  action: TipAction,
  tips: readonly Tip[],
): { state: TipState; learned: Tip[] } {
  const learned = tips.filter(
    (tip) => tip.learnedBy === action && !state.learned.includes(tip.id),
  );
  return {
    state: {
      ...state,
      // Counts stop mattering past the largest threshold; cap them anyway.
      counts: {
        ...state.counts,
        [action]: Math.min((state.counts[action] ?? 0) + 1, 1000),
      },
      learned: [...state.learned, ...learned.map((tip) => tip.id)],
    },
    learned,
  };
}

/** Whether `tip` is about `view`, the main area's `data-view` or `page`. */
export function tipFits(tip: Tip, view: string): boolean {
  return tip.where === 'anywhere' || tip.where.includes(view);
}

/**
 * The tip to show now in `view`, if any: the first one about that view
 * whose action happened often enough, that the user hasn't learned or seen,
 * and only if tips are on and the last one showed long enough ago.
 */
export function tipToShow(
  state: TipState,
  tips: readonly Tip[],
  now: number,
  view: string,
): Tip | undefined {
  if (state.frequency === 'off') return undefined;
  const gap = GAPS[state.frequency];
  if (state.lastShown !== undefined && now - state.lastShown < gap) {
    return undefined;
  }
  return tips.find(
    (tip) =>
      tipFits(tip, view) &&
      tipStatus(state, tip) === 'new' &&
      (state.counts[tip.when.action] ?? 0) >= tip.when.count,
  );
}

/** The state once `tip` showed at `now`. */
export function markShown(state: TipState, tip: Tip, now: number): TipState {
  return { ...state, seen: [...state.seen, tip.id], lastShown: now };
}

/**
 * The state as if `tip` never showed: it went before the user could read
 * it (they left its view). `shown` says when it showed and what
 * `lastShown` was before; a tip shown since (in another window) keeps its
 * time.
 */
export function unmarkShown(
  state: TipState,
  tip: Tip,
  shown: { at: number; before: number | undefined },
): TipState {
  const next: TipState = {
    ...state,
    seen: state.seen.filter((id) => id !== tip.id),
  };
  if (state.lastShown !== shown.at) return next;
  if (shown.before === undefined) delete next.lastShown;
  else next.lastShown = shown.before;
  return next;
}

/** Saved state as the coach can trust it; anything unreadable starts over. */
export function readState(raw: unknown): TipState {
  if (typeof raw !== 'object' || raw === null) return EMPTY_STATE;
  const value = raw as Partial<Record<keyof TipState, unknown>>;
  const ids = (list: unknown) =>
    Array.isArray(list)
      ? list.filter((id): id is string => typeof id === 'string').slice(0, 500)
      : [];
  const counts: Record<string, number> = {};
  if (typeof value.counts === 'object' && value.counts !== null) {
    for (const [action, count] of Object.entries(value.counts).slice(0, 500)) {
      if (typeof count === 'number' && Number.isFinite(count)) {
        counts[action] = count;
      }
    }
  }
  return {
    frequency: (TIP_FREQUENCIES as readonly unknown[]).includes(value.frequency)
      ? (value.frequency as TipFrequency)
      : 'normal',
    counts,
    learned: ids(value.learned),
    seen: ids(value.seen),
    ...(typeof value.lastShown === 'number' && Number.isFinite(value.lastShown)
      ? { lastShown: value.lastShown }
      : {}),
  };
}
