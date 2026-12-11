import type { IconName } from '../icons.ts';

/** One entry of a picker's menu. */
export interface PickerChoice {
  readonly value: string;
  readonly text: string;
  /** Shown but not pickable; `title` can say why. */
  readonly disabled?: boolean;
  readonly title?: string;
  /** The heading it sits under; neighbours with the same one share it. */
  readonly group?: string;
  /**
   * What the button shows once it is picked, when the menu's `text` needs
   * its heading to make sense (a model and its route).
   */
  readonly shown?: string;
  /** An icon before its words, in the menu and on the button (a status). */
  readonly icon?: IconName;
}

/** How long typed letters stay together as one search. */
export const TYPEAHEAD_MS = 600;

/**
 * The next pickable choice from `from`, moving by `step` (1 down, -1 up) and
 * stopping at the ends. Stays at `from` when nothing pickable lies that way.
 */
export function stepFrom(
  choices: readonly PickerChoice[],
  from: number,
  step: 1 | -1,
): number {
  for (let at = from + step; at >= 0 && at < choices.length; at += step) {
    if (!choices[at]?.disabled) return at;
  }
  return from;
}

/** The first pickable choice from one end: `1` from the top, `-1` from the bottom. */
export function edge(choices: readonly PickerChoice[], step: 1 | -1): number {
  const found = stepFrom(choices, step === 1 ? -1 : choices.length, step);
  return found === -1 || found === choices.length ? -1 : found;
}

/**
 * The pickable choice whose text starts with `typed`, searching from `from`
 * and wrapping round. Typing one letter again (`b`, `bb`) moves on to the
 * next choice with that letter, as native menus do. -1 when none matches.
 */
export function matchTyped(
  choices: readonly PickerChoice[],
  typed: string,
  from: number,
): number {
  const lower = typed.toLowerCase();
  const repeated = [...lower].every((char) => char === lower[0]);
  const search = repeated ? lower.slice(0, 1) : lower;
  // A repeated letter moves past the current choice; a word may stay on it.
  const start = repeated ? from + 1 : Math.max(from, 0);
  const count = choices.length;
  for (let offset = 0; offset < count; offset += 1) {
    const at = (((start + offset) % count) + count) % count;
    const choice = choices[at];
    if (
      choice &&
      !choice.disabled &&
      choice.text.toLowerCase().startsWith(search)
    ) {
      return at;
    }
  }
  return -1;
}

/** Choices from values and their labels. */
export function labelled<T extends string>(
  values: readonly T[],
  labels: Record<T, string>,
): PickerChoice[] {
  return values.map((value) => ({ value, text: labels[value] }));
}
