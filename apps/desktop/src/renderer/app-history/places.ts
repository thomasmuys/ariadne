import type { HistoryStep } from '../../app-history/channels.ts';

/**
 * A place the main area showed, as Back and Forward return to it: a page,
 * the task list or one task, or a view in the page's place (by its
 * `data-view` name; a project's home with its project).
 */
export type Place =
  | { kind: 'page'; id: string }
  | { kind: 'tasks'; task: string | undefined }
  | { kind: 'view'; name: string; project?: string };

/** How many places a window keeps; the oldest go first. */
export const MAX_PLACES = 100;

export function samePlace(a: Place | undefined, b: Place | undefined): boolean {
  if (!a || !b) return a === b;
  if (a.kind === 'page') return b.kind === 'page' && a.id === b.id;
  if (a.kind === 'tasks') return b.kind === 'tasks' && a.task === b.task;
  return b.kind === 'view' && a.name === b.name && a.project === b.project;
}

/**
 * The places a window showed, oldest first, and where the user is among
 * them, as a web browser keeps its pages: a new place drops the ones ahead.
 */
export class PlaceHistory {
  readonly #places: Place[] = [];
  #index = -1;
  readonly #max: number;

  constructor(max = MAX_PLACES) {
    this.#max = max;
  }

  /** The place the user is at, as far as the history knows. */
  get current(): Place | undefined {
    return this.#places[this.#index];
  }

  /** Notes that the user went to `place`; staying at the same place adds nothing. */
  visit(place: Place): void {
    if (samePlace(place, this.current)) return;
    this.#places.splice(this.#index + 1);
    this.#places.push(place);
    if (this.#places.length > this.#max) this.#places.shift();
    this.#index = this.#places.length - 1;
  }

  /**
   * Moves one place back or forward, past places `usable` turns down (a
   * deleted page), and returns it; undefined, and no move, when none is left.
   */
  step(
    step: HistoryStep,
    usable: (place: Place) => boolean,
  ): Place | undefined {
    const at = this.#find(step, usable);
    if (at === undefined) return undefined;
    this.#index = at;
    return this.#places[at];
  }

  /** Whether `step` would find a place `usable` takes. */
  canStep(step: HistoryStep, usable: (place: Place) => boolean): boolean {
    return this.#find(step, usable) !== undefined;
  }

  #find(
    step: HistoryStep,
    usable: (place: Place) => boolean,
  ): number | undefined {
    const delta = step === 'back' ? -1 : 1;
    const places = this.#places;
    for (
      let at = this.#index + delta;
      at >= 0 && at < places.length;
      at += delta
    ) {
      if (usable(places[at]!)) return at;
    }
    return undefined;
  }
}
