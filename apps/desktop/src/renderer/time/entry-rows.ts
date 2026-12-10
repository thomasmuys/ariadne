import { entryMs, trackedMs, type TimeEntry } from '@ariadne/contracts';
import { clockText, durationText, entryRangeText } from './time-text.ts';

interface EntryActions {
  edit(entry: TimeEntry): void;
  delete(entry: TimeEntry): void;
}

/** One entry's row: its day and times, how long it ran, and its actions. */
function entryRow(entry: TimeEntry, actions: EntryActions): HTMLLIElement {
  const item = document.createElement('li');
  item.dataset.id = entry.id;
  if (entry.endedAt === null) item.dataset.running = '';
  const range = document.createElement('span');
  range.className = 'task-time-range';
  range.textContent = entryRangeText(entry);
  const length = document.createElement('span');
  length.className = 'task-time-length';
  const button = (text: string, className: string, act: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = className;
    b.textContent = text;
    // Starts with the visible word, so voice control finds it.
    b.setAttribute('aria-label', `${text}, ${range.textContent}`);
    b.dataset.focusKey = `time:${entry.id}:${text.toLowerCase()}`;
    b.addEventListener('click', act);
    return b;
  };
  item.append(
    range,
    length,
    button('Edit', 'quiet small', () => actions.edit(entry)),
    button('Delete', 'quiet small danger', () => actions.delete(entry)),
  );
  return item;
}

/**
 * Writes the total and each row's length, and nothing else, so a ticking
 * timer never replaces a button under the pointer.
 */
function drawTimes(
  total: HTMLElement,
  list: HTMLElement,
  entries: readonly TimeEntry[],
  now: Date,
): void {
  total.textContent = `Total ${durationText(trackedMs(entries, now))}`;
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  for (const item of list.querySelectorAll<HTMLElement>('li')) {
    const entry = byId.get(item.dataset.id ?? '');
    const length = item.querySelector('.task-time-length');
    if (!entry || !length) continue;
    const ms = entryMs(entry, now);
    length.textContent =
      entry.endedAt === null ? clockText(ms) : durationText(ms);
  }
}

export interface EntryList {
  readonly element: HTMLUListElement;
  /** Says what goes here while there are no entries. */
  readonly empty: HTMLElement;
  /** Shows these entries, ticking while one runs. */
  show(entries: readonly TimeEntry[]): void;
  /** Empties the list at once, for another task. */
  clear(): void;
}

/**
 * A task's time entries, newest first, with the task's total in `total`. A
 * running entry ticks every second. A new list waits while the pointer is
 * down on a row, so the click lands; focus stays on the same button, or
 * moves to `fallbackFocus` when its row is gone.
 */
export function createEntryList({
  labelledBy,
  total,
  fallbackFocus,
  now,
  ...actions
}: EntryActions & {
  labelledBy: string;
  total: HTMLElement;
  fallbackFocus: HTMLElement;
  now: () => Date;
}): EntryList {
  const list = document.createElement('ul');
  list.className = 'task-time-entries';
  list.setAttribute('aria-labelledby', labelledBy);
  const empty = document.createElement('p');
  empty.className = 'hint task-time-empty';
  empty.textContent = 'No time tracked yet. Start the timer or add time.';
  let entries: readonly TimeEntry[] = [];
  let ticker: ReturnType<typeof setInterval> | undefined;
  let pressing = false;
  let heldBack = false;
  const tick = () => {
    // Nothing to tick while the task view is hidden; showing it draws again.
    if (!list.closest('[hidden]')) drawTimes(total, list, entries, now());
  };

  function draw(): void {
    heldBack = false;
    empty.hidden = entries.length > 0;
    const active = document.activeElement;
    const focused =
      active instanceof HTMLElement && list.contains(active)
        ? active.dataset.focusKey
        : undefined;
    list.replaceChildren(...entries.map((entry) => entryRow(entry, actions)));
    if (focused !== undefined)
      (
        list.querySelector<HTMLElement>(`[data-focus-key="${focused}"]`) ??
        fallbackFocus
      ).focus();
    tick();
    clearInterval(ticker);
    ticker = entries.some((entry) => entry.endedAt === null)
      ? setInterval(tick, 1000)
      : undefined;
  }

  list.addEventListener('pointerdown', () => (pressing = true));
  // The task view makes one list for the app's lifetime, so these stay.
  const release = () => {
    pressing = false;
    // After the click that this release ends.
    if (heldBack) setTimeout(() => heldBack && !pressing && draw(), 0);
  };
  document.addEventListener('pointerup', release);
  document.addEventListener('pointercancel', release);

  return {
    element: list,
    empty,
    show(next) {
      entries = next;
      if (pressing) heldBack = true;
      else draw();
    },
    clear() {
      pressing = false;
      entries = [];
      draw();
    },
  };
}
