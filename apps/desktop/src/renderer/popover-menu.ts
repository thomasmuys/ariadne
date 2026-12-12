export interface PopoverMenuOptions {
  /** The button that opens and closes the popover. */
  button: HTMLButtonElement;
  /** The popover. */
  panel: HTMLElement;
  /** Runs each time the popover opens, to load what it shows. */
  onShow?(): void;
  /** Runs each time it closes, to stop what `onShow` started. */
  onHide?(): void;
}

export interface PopoverMenu {
  readonly open: boolean;
  /** Shows the popover; `focus: false` leaves the keyboard where it is (hover). */
  show(focus?: boolean): void;
  /** Hides the popover; `returnFocus` puts the keyboard back on the button. */
  hide(returnFocus: boolean): void;
}

const FOCUSABLE =
  'button:not([disabled]), select:not([disabled]), input:not([disabled]), [tabindex="0"]';

/**
 * A popover opened by a button, such as the browser's profile menu. It
 * closes on Escape, on the button, on a click elsewhere in the window and
 * when focus moves on to something outside it, but not when the window loses focus (switching to another app)
 * or when a part inside redraws the control that had focus.
 */
export function createPopoverMenu({
  button,
  panel,
  onShow,
  onHide,
}: PopoverMenuOptions): PopoverMenu {
  function show(focus = true): void {
    if (!panel.hidden) return;
    panel.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    onShow?.();
    if (focus) panel.querySelector<HTMLElement>(FOCUSABLE)?.focus();
  }

  function hide(returnFocus: boolean): void {
    if (panel.hidden) return;
    const hadFocus =
      panel.contains(document.activeElement) ||
      document.activeElement === document.body;
    panel.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    onHide?.();
    if (returnFocus && hadFocus) button.focus();
  }

  button.addEventListener('click', () => {
    if (panel.hidden) show();
    else hide(true);
  });

  const onEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || panel.hidden) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    hide(true);
  };
  panel.addEventListener('keydown', onEscape);
  // Shift+Tab back to the button leaves the popover open: Escape there too.
  button.addEventListener('keydown', onEscape);

  document.addEventListener(
    'pointerdown',
    (event) => {
      const target = event.target as Node | null;
      if (panel.hidden || !target) return;
      if (panel.contains(target) || button.contains(target)) return;
      hide(false);
      // A click on nothing focusable would drop focus to the window.
      if (document.activeElement === document.body) button.focus();
    },
    true,
  );

  panel.addEventListener('focusout', (event) => {
    // No next element: the window lost focus or a part redrew its control.
    const next = event.relatedTarget;
    if (!(next instanceof Node)) return;
    if (panel.contains(next) || next === button) return;
    hide(false);
  });

  return {
    get open() {
      return !panel.hidden;
    },
    show,
    hide,
  };
}
