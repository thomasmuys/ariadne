import { errorText } from './error-text.ts';

/** How long a notice shows. */
const NOTICE_MS = 6000;

/** The window's notice bar: short messages that go away on their own. */
export function createNotice(element: HTMLElement): {
  showNotice(text: string): void;
  showError(error: unknown): void;
  /** Reports a failed promise in the notice bar. */
  run(work: Promise<unknown>): void;
} {
  let timer: ReturnType<typeof setTimeout> | undefined;
  function showNotice(text: string): void {
    element.textContent = text;
    element.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => (element.hidden = true), NOTICE_MS);
  }
  function showError(error: unknown): void {
    showNotice(
      error instanceof Error ? errorText(error) : 'Something went wrong.',
    );
  }
  return { showNotice, showError, run: (work) => void work.catch(showError) };
}
