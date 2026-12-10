/**
 * Marks a button busy without dropping its focus: `disabled` would send the
 * focus to the page (lessons, PR for #451). Presses are ignored in code.
 */
export function setBusy(control: HTMLButtonElement, on: boolean): void {
  if (on) control.setAttribute('aria-disabled', 'true');
  else control.removeAttribute('aria-disabled');
}

/** Whether `setBusy` marked the button busy. */
export const isBusy = (control: HTMLButtonElement): boolean =>
  control.getAttribute('aria-disabled') === 'true';
