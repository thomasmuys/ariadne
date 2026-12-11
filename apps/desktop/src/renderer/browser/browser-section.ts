import { button, el } from '../dom.ts';
import type { SettingsSection } from '../settings/settings-section.ts';
import { mountAgentsProfileSetting } from './agents-profile-setting.ts';
import { mountBookmarkImportSetting } from './bookmark-import-setting.ts';
import { mountDefaultBrowserSetting } from './default-browser-setting.ts';
import { mountDownloadsSetting } from './downloads-setting.ts';
import { mountExtensionsSetting } from './extensions-setting.ts';
import { mountLinkTargetSetting } from './link-target-setting.ts';
import { mountOutsideLinksSetting } from './outside-links-setting.ts';
import { mountSitePermissionsSetting } from './site-permissions-setting.ts';

/**
 * Settings > Browser: whether Ariadne is the default browser, which
 * profile opens links from other apps, where web links open, the folder
 * downloads go to, the profile agents browse in, what each site may use,
 * each profile's extensions and bookmark import from other browsers.
 * Profiles are added, renamed and removed
 * from the profile menu beside the browser's tabs, which this opens.
 */
export const browserSection: SettingsSection = {
  id: 'browser',
  label: 'Browser',
  group: 'Apps',
  description:
    'Whether Ariadne is your default browser, which profile opens links from other apps, where web links open, where browser downloads are saved, where agents browse, what sites may use, each profile’s extensions, and bookmarks to bring in from Chrome, Edge or a bookmarks file. Each browser profile keeps its own sign-ins and cookies: add, rename or remove profiles from the profile menu at the end of the browser’s tab row.',
  keywords: [
    'profiles',
    'cookies',
    'sign-in',
    'web',
    'links',
    'default browser',
    'other apps',
    'site rules',
    'downloads',
    'folder',
    'agents',
    'permissions',
    'camera',
    'microphone',
    'notifications',
    'location',
    'clipboard',
    'extensions',
    'password manager',
    'add-ons',
    'bookmarks',
    'import',
    'favorites',
    'chrome',
    'edge',
  ],
  mount(root, { api, openView }) {
    root.append(
      el(
        'div',
        { className: 'settings-actions' },
        button('Open the browser', () => openView('browser')),
      ),
    );
    const defaultBrowser = mountDefaultBrowserSetting(root, api);
    const outsideLinks = mountOutsideLinksSetting(root, api);
    const links = mountLinkTargetSetting(root, api);
    const downloads = mountDownloadsSetting(root, api);
    const agents = mountAgentsProfileSetting(root, api);
    const sites = mountSitePermissionsSetting(root, api);
    const extensions = mountExtensionsSetting(root, api, openView);
    const bookmarks = mountBookmarkImportSetting(root, api);
    return {
      show() {
        defaultBrowser.show?.();
        outsideLinks.show?.();
        links.show?.();
        downloads.show?.();
        agents.show?.();
        sites.show?.();
        extensions.show?.();
        bookmarks.show?.();
      },
    };
  },
};
