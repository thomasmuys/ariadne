/**
 * A card's answer buttons: all of them wait while an answer is on its way,
 * and the one pressed says what it does meanwhile ("Allowing…").
 */
export interface BusyButtons {
  /** The user pressed `button`: it says its busy words until enabled again. */
  press(button: HTMLButtonElement): void;
  setEnabled(enabled: boolean): void;
}

export function busyButtons(
  busyWords: ReadonlyMap<HTMLButtonElement, string>,
): BusyButtons {
  let pressed: { button: HTMLButtonElement; text: string } | undefined;
  return {
    press(button) {
      pressed = { button, text: button.textContent };
    },
    setEnabled(enabled) {
      for (const button of busyWords.keys()) button.disabled = !enabled;
      if (!pressed) return;
      if (enabled) {
        pressed.button.textContent = pressed.text;
        pressed = undefined;
      } else {
        pressed.button.textContent =
          busyWords.get(pressed.button) ?? pressed.text;
      }
    },
  };
}
