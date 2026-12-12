import type { AriadneBridge } from '../../ipc.ts';
import { el } from '../dom.ts';
import type { SettingsSection } from '../settings/settings-section.ts';
import { latestAnswer, type Asked } from '../latest-answer.ts';
import {
  createPauseSetting,
  NOTICE_PAUSE_ID,
} from '../notices/pause-setting.ts';
import {
  createMeetingAlertSetting,
  MEETING_ALERT_ID,
} from '../calendars/meeting-alert-setting.ts';

export type NoticeSettingApi = Pick<
  AriadneBridge,
  'getRunNotices' | 'setRunNotices' | 'onRunNotices'
>;

/**
 * The Settings switch for desktop notifications about agent runs. The main
 * process keeps the choice and shows the notifications.
 */
export function createNoticeSetting(
  root: HTMLElement,
  api: NoticeSettingApi,
): void {
  const box = el('input', {
    type: 'checkbox',
    id: 'run-notices',
    checked: true,
  });
  const label = el(
    'label',
    { className: 'setting-check' },
    box,
    'Notify me when an agent run needs me or finishes, for task reminders and before meetings',
  );
  root.replaceChildren(label);

  /** Answers to older requests must not undo a newer choice. */
  const answers = latestAnswer();
  const show = (enabled: boolean) => {
    box.checked = enabled;
  };
  const reload = (sent: Asked) =>
    api.getRunNotices().then(
      (enabled) => {
        if (!sent.stale()) show(enabled);
      },
      // Main always answers; if not, the box keeps the last known state.
      () => undefined,
    );

  box.addEventListener('change', () => {
    const sent = answers.ask();
    // Ask again so the box shows what is really in force.
    api.setRunNotices(box.checked).catch(() => reload(sent));
  });
  api.onRunNotices((enabled) => {
    answers.drop();
    show(enabled);
  });
  void reload(answers.ask());
}

/**
 * Settings > Notifications: the switch for every desktop notification,
 * Pause notifications, and how long before a meeting its notification
 * comes.
 */
export const notificationsSection: SettingsSection = {
  id: 'notifications',
  label: 'Notifications',
  group: 'General',
  keywords: ['notify', 'alerts', 'runs', 'reminders', 'meetings', 'pause'],
  settings: [
    {
      label:
        'Notify me when an agent run needs me or finishes, for task reminders and before meetings',
      help: 'Every desktop notification Ariadne shows, while it is in the background.',
      keywords: ['notifications', 'alerts', 'reminders', 'do not disturb'],
      anchor: 'run-notices',
    },
    {
      label: 'Notify before meetings',
      help: 'How long before each meeting in your calendars, or off.',
      keywords: ['calendar', 'events', 'remind', 'join', 'call', 'minutes'],
      anchor: MEETING_ALERT_ID,
    },
    {
      label: 'Pause notifications',
      help: 'Hold every notification back for an hour, until 08:00, or until you turn them back on.',
      keywords: ['do not disturb', 'quiet', 'mute', 'snooze', 'focus'],
      anchor: NOTICE_PAUSE_ID,
    },
  ],
  mount(root, context) {
    const holder = el('div', { id: 'notifications' });
    const meetings = createMeetingAlertSetting(context);
    const pause = createPauseSetting(
      context.api,
      context.commands,
      context.onError,
    );
    root.append(
      holder,
      pause.element,
      meetings.element,
      el('p', {
        className: 'settings-intro',
        textContent:
          'Meetings notify while Ariadne is open, with Join when they have a call link. All-day events and meetings you declined don’t notify.',
      }),
    );
    createNoticeSetting(holder, context.api);
    return {
      show: () => {
        meetings.load();
        pause.show();
      },
      hide: () => meetings.hide(),
      setConnected: (connected) => meetings.setConnected(connected),
    };
  },
};
