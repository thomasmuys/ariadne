export interface SettingsMenuOptions {
  /** The footer's Settings button. */
  button: HTMLButtonElement;
  /** The popover it opens: theme, notifications, quick capture, AI, backups, tips, version and updates. */
  panel: HTMLElement;
  /** Runs each time the popover opens, to load what it shows. */
  onShow?(): void;
}

export interface SettingsMenu {
  readonly open: boolean;
  show(): void;
  /** Hides the popover; `returnFocus` puts the keyboard back on the button. */
  hide(returnFocus: boolean): void;
  /**
   * Marks the Settings button while something inside needs the user (an
   * update is ready, the capture shortcut is taken). `undefined` clears it.
   */
  flag(key: string, reason: string | undefined): void;
}

const FOCUSABLE =
  'button:not([disabled]), select:not([disabled]), input:not([disabled]), [tabindex="0"]';

/**
 * The sidebar footer's Settings popover. It closes on Escape, on the button,
 * on a click elsewhere in the window and when focus moves on to something
 * outside it, but not when the window loses focus (switching to another app)
 * or when a part inside redraws the control that had focus.
 */
export function createSettingsMenu({
  button,
  panel,
  onShow,
}: SettingsMenuOptions): SettingsMenu {
  const reasons = new Map<string, string>();

  function show(): void {
    if (!panel.hidden) return;
    panel.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    onShow?.();
    panel.querySelector<HTMLElement>(FOCUSABLE)?.focus();
  }

  function hide(returnFocus: boolean): void {
    if (panel.hidden) return;
    const hadFocus =
      panel.contains(document.activeElement) ||
      document.activeElement === document.body;
    panel.hidden = true;
    button.setAttribute('aria-expanded', 'false');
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

  function flag(key: string, reason: string | undefined): void {
    if (reason === undefined) reasons.delete(key);
    else reasons.set(key, reason);
    const text = [...reasons.values()].join(' ');
    if (text) {
      button.dataset.attention = 'true';
      button.title = text;
      button.setAttribute('aria-description', text);
    } else {
      delete button.dataset.attention;
      button.removeAttribute('title');
      button.removeAttribute('aria-description');
    }
  }

  return {
    get open() {
      return !panel.hidden;
    },
    show,
    hide,
    flag,
  };
}
