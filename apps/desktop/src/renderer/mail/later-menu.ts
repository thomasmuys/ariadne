import { button, el } from '../dom.ts';
import { createMenuButton, type MenuChoice } from '../menu-button.ts';
import { reminderText, reminderTime } from '../tasks/task-reminder.ts';
import { createReminderAt } from '../reminder-at/reminder-at.ts';

/** A quick pick in the Snooze and Send later menus. */
type LaterPick = 'today' | 'tomorrow' | 'weekend' | 'week';

/** Hour mornings start at: tomorrow, the weekend and next week. */
const MORNING = 9;
/** Hours on for Later today. */
const LATER_HOURS = 3;

/** `date` at `hour`:00, `days` days on, in local time. */
function dayAt(date: Date, days: number, hour: number): Date {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + days,
    hour,
  );
}

const weekday = (at: Date) =>
  at.toLocaleDateString(undefined, { weekday: 'short' });

/**
 * The quick picks at `now`, each with its time and its words: later today
 * (a few whole hours on, while that is still today), tomorrow morning,
 * this weekend (Saturday morning, on weekdays) and next week (Monday
 * morning).
 */
export function laterPicks(
  now: Date,
): { pick: LaterPick; at: Date; label: string }[] {
  const day = now.getDay();
  const today = dayAt(now, 0, now.getHours() + LATER_HOURS);
  const picks: { pick: LaterPick; at: Date; name: string }[] = [];
  if (today.getDate() === now.getDate())
    picks.push({ pick: 'today', at: today, name: 'Later today' });
  picks.push({
    pick: 'tomorrow',
    at: dayAt(now, 1, MORNING),
    name: 'Tomorrow',
  });
  // Saturday is tomorrow on a Friday: that pick says so already.
  if (day >= 1 && day <= 4)
    picks.push({
      pick: 'weekend',
      at: dayAt(now, 6 - day, MORNING),
      name: 'This weekend',
    });
  // On a Sunday, Monday morning is tomorrow: that pick says so already.
  if (day !== 0)
    picks.push({
      pick: 'week',
      at: dayAt(now, 8 - day, MORNING),
      name: 'Next week',
    });
  return picks.map(({ pick, at, name }) => ({
    pick,
    at,
    label:
      pick === 'today'
        ? `${name}, ${reminderTime(at)}`
        : `${name}, ${weekday(at)} ${reminderTime(at)}`,
  }));
}

/** When something comes back or goes out, in words: "Tomorrow, 09:00". */
export const laterText = (at: Date, now = new Date()) => reminderText(at, now);

/** The same inside a sentence: "tomorrow, 09:00". */
export const laterWords = (at: Date, now = new Date()) =>
  laterText(at, now).replace(/^(Today|Tomorrow)/, (day) => day.toLowerCase());

interface LaterChoice extends MenuChoice {
  pick: LaterPick | 'custom';
}

export interface LaterMenu {
  /** The button, its menu and the date and time field. */
  readonly element: HTMLElement;
  readonly button: HTMLButtonElement;
  /** Opens the menu, as its key does. */
  open(): void;
}

/**
 * A button with a menu of times ahead: the quick picks, then "Pick a date
 * and time…", which shows a date and time field beside it. Snooze and
 * Send later use it; `choose` gets the moment picked.
 */
export function createLaterMenu({
  text,
  name,
  title,
  className = 'quiet small',
  now = () => new Date(),
  choose,
  within,
}: {
  /** What the button says. */
  text: string;
  /** What the menu and the date and time field are called. */
  name: string;
  /** The button's tooltip, with its key. */
  title: string;
  className?: string;
  now?: () => Date;
  choose(at: Date): void;
  /** The panel the menu never runs past. */
  within?: () => Element | null;
}): LaterMenu {
  const opener = button(text, () => undefined, { className, title });
  const menu = el('div', { className: 'menu mail-later-menu', hidden: true });
  const custom = createReminderAt(name, {
    current: null,
    now,
    send: (at) => {
      custom.hide(opener);
      choose(new Date(at));
    },
    close: () => custom.hide(opener),
  });
  custom.element.classList.add('mail-later-at');
  custom.element.hidden = true;
  const dropdown = createMenuButton<LaterChoice>({
    button: opener,
    menu,
    choices: () => [
      ...laterPicks(now()).map(({ pick, label }) => ({ pick, label })),
      { pick: 'custom', label: 'Pick a date and time…', separator: true },
    ],
    choose: (choice) => {
      if (choice.pick === 'custom') {
        custom.open();
        return;
      }
      // Worked out again: the menu may have opened a while ago.
      const at = laterPicks(now()).find((each) => each.pick === choice.pick);
      // Later today ran out while the menu was open: pick the time instead.
      if (!at) return custom.open();
      // The menu let go of the keyboard: it stays where the user was.
      opener.focus();
      choose(at.at);
    },
    label: name,
    floating: true,
    ...(within ? { within } : {}),
  });
  return {
    element: el(
      'span',
      { className: 'mail-later' },
      opener,
      menu,
      custom.element,
    ),
    button: opener,
    open() {
      if (!dropdown.isOpen) opener.click();
    },
  };
}
