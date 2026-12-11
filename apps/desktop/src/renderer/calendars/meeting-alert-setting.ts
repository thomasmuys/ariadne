import { MEETING_ALERT_MINUTES, MeetingAlertSetting } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { el } from '../dom.ts';
import { latestAnswer } from '../latest-answer.ts';
import { createPicker, type Picker } from '../picker/picker.ts';

/** The picker's id, which the Settings search opens on. */
export const MEETING_ALERT_ID = 'meeting-alerts';

const OFF = 'off';

/** The picker's choices: Off, then each lead time. */
const CHOICES = [
  { value: OFF, text: 'Off' },
  ...MEETING_ALERT_MINUTES.map((minutes) => ({
    value: String(minutes),
    text: `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} before`,
  })),
];

const valueOf = (minutes: MeetingAlertSetting) =>
  minutes === null ? OFF : String(minutes);

/** The picker's value as the setting; undefined for one it doesn't know. */
function settingOf(value: string): MeetingAlertSetting | undefined {
  const parsed = MeetingAlertSetting.safeParse(
    value === OFF ? null : Number(value),
  );
  return parsed.success ? parsed.data : undefined;
}

export interface MeetingAlertContext {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  connected(): boolean;
  onError(error: unknown): void;
}

export interface MeetingAlertSettingPart {
  readonly element: HTMLElement;
  readonly picker: Picker;
  /** Loads the lead time; the picker stays off until it arrives. */
  load(): void;
  setConnected(connected: boolean): void;
}

/**
 * How long before each meeting Ariadne notifies, kept on the host so every
 * window and the notifications follow one choice. A change from another
 * window waits while the user is choosing here.
 */
export function createMeetingAlertSetting(
  context: MeetingAlertContext,
): MeetingAlertSettingPart {
  const picker = createPicker({ className: 'field', choices: CHOICES });
  picker.id = MEETING_ALERT_ID;
  picker.disabled = true;
  const element = el(
    'div',
    { className: 'settings-field' },
    el('label', {
      htmlFor: picker.id,
      textContent: 'Notify before meetings',
    }),
    picker,
  );
  /** Every load or change asks anew; the latest answer wins. */
  const answers = latestAnswer();
  /** A value from elsewhere that arrived while the picker had focus. */
  let held: MeetingAlertSetting | undefined;

  const show = (minutes: MeetingAlertSetting) => {
    if (document.hasFocus() && document.activeElement === picker)
      held = minutes;
    else picker.value = valueOf(minutes);
  };

  function load(): void {
    const asked = answers.ask();
    if (!context.connected()) {
      picker.disabled = true;
      return;
    }
    context.api.call('calendars.alertSetting', undefined).then(
      ({ minutes }) => {
        if (asked.stale()) return;
        show(minutes);
        picker.disabled = !context.connected();
      },
      (error: unknown) => {
        if (!asked.stale()) context.onError(error);
      },
    );
  }

  picker.addEventListener('blur', () => {
    if (held !== undefined) picker.value = valueOf(held);
    held = undefined;
  });

  picker.addEventListener('change', () => {
    const minutes = settingOf(picker.value);
    if (minutes === undefined) return;
    held = undefined;
    const asked = answers.ask();
    context.api
      .call('calendars.setAlertSetting', { minutes })
      .catch((error: unknown) => {
        context.onError(error);
        // Ask again so the picker shows what is really in force.
        if (!asked.stale()) load();
      });
  });

  context.api.onHostEvent((event) => {
    if (event.event !== 'calendars.alertSettingChanged') return;
    answers.drop();
    show(event.data.minutes);
  });

  return {
    element,
    picker,
    load,
    setConnected(connected) {
      if (connected) {
        load();
        return;
      }
      answers.drop();
      picker.disabled = true;
    },
  };
}
