import { keyLabel } from './commands/registry.ts';
import { dialogOpen } from './modal.ts';
import { commandKey, isMac } from './shell.ts';

/** Where the window remembers that the user hid the sidebar. */
export const SIDEBAR_KEY = 'ariadne:sidebar-collapsed';

export interface SidebarToggleOptions {
  /** The button in the sidebar's header that hides and shows it. */
  button: HTMLButtonElement;
  /** The sidebar, so focus inside it can move to the button when it hides. */
  sidebar: HTMLElement;
  /** Remembers the choice across restarts. Defaults to `localStorage`. */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}

export interface SidebarToggle {
  readonly collapsed: boolean;
  toggle(): void;
  /** Stops listening for the key. */
  dispose(): void;
}

/**
 * True for the key that hides and shows the sidebar: Ctrl+\ (Cmd+\ on
 * macOS). It also takes the physical key on layouts where it types another
 * character.
 */
export function isSidebarKey(event: KeyboardEvent): boolean {
  return (
    commandKey(event) &&
    !event.altKey &&
    !event.shiftKey &&
    (event.code === 'Backslash' || event.key === '\\')
  );
}

/**
 * Hides the sidebar down to a narrow rail with only this button, and shows it
 * again, from the button or Ctrl+\. The choice is kept across restarts. The
 * rail itself is drawn by `body.sidebar-collapsed` in sidebar.css.
 */
export function createSidebarToggle({
  button,
  sidebar,
  storage = localStorage,
}: SidebarToggleOptions): SidebarToggle {
  const keys = keyLabel('\\', isMac());
  let collapsed = false;

  function apply(next: boolean): void {
    collapsed = next;
    document.body.classList.toggle('sidebar-collapsed', collapsed);
    const label = collapsed ? 'Show sidebar' : 'Hide sidebar';
    button.setAttribute('aria-label', label);
    button.title = `${label} (${keys})`;
    button.textContent = collapsed ? '»' : '«';
  }

  function toggle(): void {
    const active = document.activeElement;
    // A menu open in the sidebar (New page from, Settings) closes the way
    // its owner closes it, so it doesn't come back open with the sidebar.
    if (!collapsed && sidebar.contains(active)) {
      active?.closest('.menu')?.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        }),
      );
    }
    apply(!collapsed);
    if (collapsed) storage.setItem(SIDEBAR_KEY, 'true');
    else storage.removeItem(SIDEBAR_KEY);
    // Whatever had focus in the sidebar is hidden now; keep the keyboard
    // where the user can bring it back.
    if (collapsed && sidebar.contains(document.activeElement)) {
      button.focus();
    }
  }

  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || !isSidebarKey(event) || dialogOpen()) {
      return;
    }
    event.preventDefault();
    // Holding the keys down would flicker the sidebar open and shut.
    if (event.repeat) return;
    toggle();
  };
  apply(storage.getItem(SIDEBAR_KEY) === 'true');
  button.addEventListener('click', toggle);
  document.addEventListener('keydown', onKey);

  return {
    get collapsed() {
      return collapsed;
    },
    toggle,
    dispose: () => document.removeEventListener('keydown', onKey),
  };
}
