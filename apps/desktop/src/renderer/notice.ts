import { errorText } from './error-text.ts';

/** How long a notice shows. */
const NOTICE_MS = 6000;
/** How long a notice with a button (Undo) shows: long enough to reach it. */
export const ACTION_NOTICE_MS = 10_000;

/** A button a notice offers, such as Undo after a delete. */
export interface NoticeAction {
  label: string;
  /** What the button says to screen readers, if more than `label`. */
  name?: string;
  run(): void;
  /**
   * The notice went without its button being pressed: its time ran out or
   * another notice took its place. A Delete finishes here.
   */
  expire?(): void;
}

export type ShowNotice = (text: string, action?: NoticeAction) => void;

/** The window's notice bar: short messages that go away on their own. */
export function createNotice(element: HTMLElement): {
  showNotice: ShowNotice;
  showError(error: unknown): void;
  /** Reports a failed promise in the notice bar. */
  run(work: Promise<unknown>): void;
} {
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The shown notice's action, until it runs or expires. */
  let pending: NoticeAction | undefined;
  /** Its action is over: it expires unless it ran. */
  function settle(): void {
    const action = pending;
    pending = undefined;
    action?.expire?.();
  }
  /** Hides the notice, unless the user is on its button: then once they leave. */
  function hide(): void {
    if (element.contains(document.activeElement)) {
      element.addEventListener('focusout', hide, { once: true });
      return;
    }
    element.hidden = true;
    settle();
  }
  // A window that closes ends what its notice waited for.
  window.addEventListener('pagehide', settle);
  function showNotice(text: string, action?: NoticeAction): void {
    element.removeEventListener('focusout', hide);
    settle();
    pending = action;
    const words = document.createElement('span');
    words.textContent = text;
    element.replaceChildren(words);
    if (action)
      element.append(
        ' ',
        actionButton(action, element, () => {
          pending = undefined;
        }),
      );
    element.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(hide, action ? ACTION_NOTICE_MS : NOTICE_MS);
  }
  function showError(error: unknown): void {
    showNotice(
      error instanceof Error ? errorText(error) : 'Something went wrong.',
    );
  }
  return { showNotice, showError, run: (work) => void work.catch(showError) };
}

/** The notice's button: it acts once, and the notice goes with it. */
function actionButton(
  action: NoticeAction,
  element: HTMLElement,
  /** Called before it runs: the action no longer expires. */
  ran: () => void,
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'small notice-action';
  button.textContent = action.label;
  if (action.name) button.setAttribute('aria-label', action.name);
  button.addEventListener(
    'click',
    () => {
      element.hidden = true;
      ran();
      action.run();
    },
    { once: true },
  );
  return button;
}
