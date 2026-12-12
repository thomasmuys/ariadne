import { when } from '../../day-time.ts';
import type { NoticePauseApi } from '../../notices/channels.ts';
import {
  PAUSE_CHOICES,
  pauseChoiceLabel,
  type PauseChoice,
  type PauseState,
} from '../../notices/pause-rules.ts';
import type { CommandRegistry } from '../commands/registry.ts';
import { el } from '../dom.ts';
import { holdWhileFocused } from '../hold-while-focused.ts';
import { latestAnswer } from '../latest-answer.ts';
import { createPicker } from '../picker/picker.ts';

/** The picker's id, which the Settings search opens on. */
export const NOTICE_PAUSE_ID = 'notice-pause';

const OFF = 'off';
/** The pause in force, while it ends at a time no choice names. */
const CURRENT = 'current';

const COMMAND_TITLES: Record<PauseChoice, string> = {
  hour: 'Pause notifications for 1 hour',
  morning: 'Pause notifications until 08:00',
  manual: 'Pause notifications until I turn them back on',
};

/** Words for the pause as it stands: "until 14:30", "until tomorrow 08:00". */
function pausedUntil(state: PauseState, now: Date): string | undefined {
  if (!state.paused) return undefined;
  return state.until === null
    ? 'until you turn them back on'
    : `until ${when(new Date(state.until), now)}`;
}

/** The line under the picker, as the pause stands. */
export function pauseHelp(state: PauseState, now: Date): string {
  const until = pausedUntil(state, now);
  return until
    ? `Paused ${until}. Notifications that come meanwhile show when the pause ends.`
    : 'Holds every notification back for a while. What comes meanwhile shows when the pause ends.';
}

/**
 * Settings › Notifications › Pause notifications (#1043): Off, For 1 hour,
 * Until tomorrow 08:00 or Until I turn them back on. Main keeps the pause
 * and applies it; the tray's menu sets the same one. Ctrl+K gets a command
 * for each choice and Resume notifications.
 */
export function createPauseSetting(
  api: NoticePauseApi,
  commands: Pick<CommandRegistry, 'add'>,
  onError: (error: unknown) => void,
): { element: HTMLElement; show(): void } {
  const picker = createPicker({ className: 'field' });
  picker.id = NOTICE_PAUSE_ID;
  const help = el('p', { className: 'settings-intro' });
  help.setAttribute('aria-live', 'polite');
  const element = el(
    'div',
    { className: 'settings-field notice-pause' },
    el('label', { htmlFor: picker.id, textContent: 'Pause notifications' }),
    picker,
    help,
  );
  let state: PauseState = { paused: false };

  function draw(next: PauseState): void {
    state = next;
    const now = new Date();
    const until = next.paused ? next.until : null;
    const choices = PAUSE_CHOICES.map((choice) => ({
      value: choice,
      text: pauseChoiceLabel(choice, now),
    }));
    const current = until && `Until ${when(new Date(until), now)}`;
    // A pause until 08:00 is the morning choice itself: no second line.
    const same = choices.find((choice) => choice.text === current);
    picker.setChoices([
      { value: OFF, text: 'Off' },
      ...(current && !same ? [{ value: CURRENT, text: current }] : []),
      ...choices,
    ]);
    picker.value = !next.paused
      ? OFF
      : same
        ? same.value
        : current
          ? CURRENT
          : 'manual';
    help.textContent = pauseHelp(next, now);
  }
  /** A change from elsewhere waits while the user is choosing here. */
  const hold = holdWhileFocused<PauseState>(picker, draw);
  const answers = latestAnswer();

  const set = (choice: PauseChoice | 'resume') => {
    hold.drop();
    answers.drop();
    const asked = answers.ask();
    api.setNoticePause(choice).catch((error: unknown) => {
      onError(error);
      // Show what is really in force.
      void api.getNoticePause().then((current) => {
        if (!asked.stale()) draw(current);
      });
    });
  };
  picker.addEventListener('change', () => {
    const { value } = picker;
    if (value === OFF) set('resume');
    else if (PAUSE_CHOICES.includes(value as PauseChoice))
      set(value as PauseChoice);
  });
  api.onNoticePause((next) => {
    answers.drop();
    hold.show(next);
  });
  /** Asks main again; the morning choice's words change at 08:00. */
  const load = () => {
    const asked = answers.ask();
    void api.getNoticePause().then((current) => {
      if (!asked.stale()) hold.show(current);
    });
  };
  load();
  draw(state);

  const keywords = ['do not disturb', 'quiet', 'mute', 'snooze', 'focus'];
  commands.add(
    ...PAUSE_CHOICES.map((choice) => ({
      id: `notifications.pause.${choice}`,
      title: COMMAND_TITLES[choice],
      keywords,
      run: () => set(choice),
    })),
    {
      id: 'notifications.resume',
      title: 'Resume notifications',
      keywords,
      enabled: () => state.paused,
      run: () => set('resume'),
    },
  );

  // Each time Settings shows the section, the words follow the clock.
  return { element, show: load };
}
