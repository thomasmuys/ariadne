import type { AriadneBridge } from '../../ipc.ts';
import { el } from '../dom.ts';
import type { SettingsSection } from '../settings/settings-section.ts';
import { latestAnswer, type Asked } from '../latest-answer.ts';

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
    'Notify me when an agent run needs me or finishes, and for task reminders',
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

/** Settings > Notifications: desktop notifications about agent runs. */
export const notificationsSection: SettingsSection = {
  id: 'notifications',
  label: 'Notifications',
  group: 'General',
  keywords: ['notify', 'alerts', 'runs', 'reminders'],
  settings: [
    {
      label: 'Notify me when an agent run needs me or finishes',
      help: 'Also for task reminders, while Ariadne is in the background.',
      keywords: ['notifications', 'alerts', 'reminders'],
      anchor: 'run-notices',
    },
  ],
  mount(root, { api }) {
    const holder = el('div', { id: 'notifications' });
    root.append(holder);
    createNoticeSetting(holder, api);
  },
};
