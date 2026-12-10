import { button, el } from '../dom.ts';
import type { SettingsSection } from '../settings/settings-section.ts';

/**
 * Settings > Browser. Profiles are added, renamed and removed from the
 * profile menu beside the browser's tabs, which this opens.
 */
export const browserSection: SettingsSection = {
  id: 'browser',
  label: 'Browser',
  group: 'Apps',
  description:
    'Each browser profile keeps its own sign-ins and cookies. Add, rename or remove profiles from the profile menu at the end of the browser’s tab row.',
  keywords: ['profiles', 'cookies', 'sign-in', 'web'],
  mount(root, { openView }) {
    root.append(
      el(
        'div',
        { className: 'settings-actions' },
        button('Open the browser', () => openView('browser')),
      ),
    );
  },
};
