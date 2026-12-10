import type { AriadneBridge } from '../../ipc.ts';
import { el } from '../dom.ts';
import type { SettingsSection } from '../settings/settings-section.ts';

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
  let sequence = 0;
  const show = (enabled: boolean) => {
    box.checked = enabled;
  };
  const reload = (sent: number) =>
    api.getRunNotices().then(
      (enabled) => {
        if (sent === sequence) show(enabled);
      },
      // Main always answers; if not, the box keeps the last known state.
      () => undefined,
    );

  box.addEventListener('change', () => {
    const sent = ++sequence;
    // Ask again so the box shows what is really in force.
    api.setRunNotices(box.checked).catch(() => reload(sent));
  });
  api.onRunNotices((enabled) => {
    sequence += 1;
    show(enabled);
  });
  void reload(++sequence);
}

/** Settings > Notifications: desktop notifications about agent runs. */
export const notificationsSection: SettingsSection = {
  id: 'notifications',
  label: 'Notifications',
  group: 'General',
  keywords: ['notify', 'alerts', 'runs', 'reminders'],
  mount(root, { api }) {
    const holder = el('div', { id: 'notifications' });
    root.append(holder);
    createNoticeSetting(holder, api);
  },
};
