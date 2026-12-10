import { button, el } from '../dom.ts';
import type { SettingsSection } from '../settings/settings-section.ts';
import { mountDownloadsSetting } from './downloads-setting.ts';

/**
 * Settings > Browser: the folder downloads go to. Profiles are added,
 * renamed and removed from the profile menu beside the browser's tabs,
 * which this opens.
 */
export const browserSection: SettingsSection = {
  id: 'browser',
  label: 'Browser',
  group: 'Apps',
  description:
    'Where browser downloads are saved. Each browser profile keeps its own sign-ins and cookies: add, rename or remove profiles from the profile menu at the end of the browser’s tab row.',
  keywords: ['profiles', 'cookies', 'sign-in', 'web', 'downloads', 'folder'],
  mount(root, { api, openView }) {
    root.append(
      el(
        'div',
        { className: 'settings-actions' },
        button('Open the browser', () => openView('browser')),
      ),
    );
    return mountDownloadsSetting(root, api);
  },
};
