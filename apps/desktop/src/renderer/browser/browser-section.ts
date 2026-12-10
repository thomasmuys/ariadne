import { button, el } from '../dom.ts';
import type { SettingsSection } from '../settings/settings-section.ts';
import { mountAgentsProfileSetting } from './agents-profile-setting.ts';
import { mountDownloadsSetting } from './downloads-setting.ts';
import { mountLinkTargetSetting } from './link-target-setting.ts';

/**
 * Settings > Browser: where web links open, the folder downloads go to and
 * the profile agents browse in. Profiles are added, renamed and removed from the profile menu
 * beside the browser's tabs, which this opens.
 */
export const browserSection: SettingsSection = {
  id: 'browser',
  label: 'Browser',
  group: 'Apps',
  description:
    'Where web links open, where browser downloads are saved, and where agents browse. Each browser profile keeps its own sign-ins and cookies: add, rename or remove profiles from the profile menu at the end of the browser’s tab row.',
  keywords: [
    'profiles',
    'cookies',
    'sign-in',
    'web',
    'links',
    'default browser',
    'downloads',
    'folder',
    'agents',
  ],
  mount(root, { api, openView }) {
    root.append(
      el(
        'div',
        { className: 'settings-actions' },
        button('Open the browser', () => openView('browser')),
      ),
    );
    const links = mountLinkTargetSetting(root, api);
    const downloads = mountDownloadsSetting(root, api);
    const agents = mountAgentsProfileSetting(root, api);
    return {
      show() {
        links.show?.();
        downloads.show?.();
        agents.show?.();
      },
    };
  },
};
