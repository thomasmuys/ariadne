/** Shows values from elsewhere on a control, never under the user's hand. */
export interface FocusHold<T> {
  /** Shows `value` now, or once the control loses focus if it has it. */
  show(value: T): void;
  /** Forgets a held value: the user's own choice is newer. */
  drop(): void;
  /** The value waiting for focus to leave, if any. */
  held(): T | undefined;
}

/**
 * Holds a value from elsewhere (another window, a host event) while the
 * user is choosing in `control`, and shows it when focus leaves. A window
 * in the background keeps its focused element, so the window counts too.
 */
export function holdWhileFocused<T>(
  control: HTMLElement,
  apply: (value: T) => void,
): FocusHold<T> {
  let held: { value: T } | undefined;
  control.addEventListener('blur', () => {
    if (held) apply(held.value);
    held = undefined;
  });
  return {
    show(value) {
      if (document.hasFocus() && document.activeElement === control)
        held = { value };
      else apply(value);
    },
    drop() {
      held = undefined;
    },
    held: () => held?.value,
  };
}
