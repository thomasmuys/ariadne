import { button, el } from '../dom.ts';
import type { SettingsSection } from '../settings/settings-section.ts';
import { mountAdBlockSetting } from './ad-block-setting.ts';
import { mountAgentsProfileSetting } from './agents-profile-setting.ts';
import { mountBookmarkImportSetting } from './bookmark-import-setting.ts';
import { mountDefaultBrowserSetting } from './default-browser-setting.ts';
import { mountDownloadsSetting } from './downloads-setting.ts';
import { mountExtensionsSetting } from './extensions-setting.ts';
import { mountLinkTargetSetting } from './link-target-setting.ts';
import { mountOnStartSetting } from './on-start-setting.ts';
import { mountOutsideLinksSetting } from './outside-links-setting.ts';
import { mountSitePermissionsSetting } from './site-permissions-setting.ts';

/**
 * Settings > Browser: whether Ariadne is the default browser, which
 * profile opens links from other apps, where web links open, whether tabs
 * come back at start, the folder downloads go to, the profile agents browse
 * in, ad and tracker blocking,
 * what each site may use, each profile's extensions and bookmark import
 * from other browsers.
 * Profiles are added, renamed and removed
 * from the profile menu beside the browser's tabs, which this opens.
 */
export const browserSection: SettingsSection = {
  id: 'browser',
  label: 'Browser',
  group: 'Apps',
  description:
    'Whether Ariadne is your default browser, which profile opens links from other apps, where web links open, whether your tabs come back when Ariadne starts, where browser downloads are saved, where agents browse, ad and tracker blocking, what sites may use, each profile’s extensions, and bookmarks to bring in from Chrome, Edge or a bookmarks file. Each browser profile keeps its own sign-ins and cookies: add, rename or remove profiles from the profile menu at the end of the browser’s tab row.',
  keywords: [
    'profiles',
    'cookies',
    'sign-in',
    'web',
    'links',
    'tabs',
    'on start',
    'restore',
    'session',
    'continue where you left off',
    'default browser',
    'other apps',
    'site rules',
    'downloads',
    'folder',
    'agents',
    'ads',
    'ad blocker',
    'trackers',
    'privacy',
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
  settings: [
    {
      label: 'Default browser',
      help: 'Make Ariadne the browser that opens links on this computer.',
      keywords: ['make default'],
      anchor: 'browser-default',
    },
    {
      label: 'Links from other apps',
      help: 'Open a site in one profile when you click its link in another app.',
      keywords: ['profile', 'site rules'],
      anchor: 'browser-rule-site',
    },
    {
      label: 'Open web links in',
      help: 'Ariadne’s browser or your usual one.',
      keywords: ['external', 'system browser'],
      anchor: 'browser-link-target',
    },
    {
      label: 'Downloads folder',
      help: 'Where the browser saves downloads.',
      keywords: ['save', 'download'],
      anchor: 'browser-downloads-folder',
    },
    {
      label: 'Agents browse in',
      help: 'The browser profile agents use.',
      keywords: ['agent profile'],
      anchor: 'browser-agent-profile',
    },
    {
      label: 'Clear agents’ sign-ins',
      help: 'Signs agents out of every site.',
      keywords: ['cookies', 'sign out'],
      anchor: 'browser-clear-agent-profile',
    },
    {
      label: 'Block ads and trackers',
      help: 'In every profile, agents’ too.',
      keywords: ['ad blocker', 'adblock', 'privacy', 'tracking'],
      anchor: 'browser-ad-block',
    },
    {
      label: 'Site permissions',
      help: 'Camera, microphone, notifications, location and clipboard, per site.',
      keywords: ['camera', 'microphone', 'location', 'clipboard', 'reset'],
      anchor: 'browser-site-permissions',
    },
    {
      label: 'Extensions',
      help: 'Password managers and other Chrome extensions, per profile.',
      keywords: ['chrome web store', 'password manager', 'add-ons', 'plugins'],
      anchor: 'browser-extensions-title',
    },
    {
      label: 'Import bookmarks',
      help: 'From Chrome or Edge, or a bookmarks file.',
      keywords: ['favourites', 'favorites', 'chrome', 'edge', 'firefox'],
      anchor: 'browser-bookmark-import',
    },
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
    const onStart = mountOnStartSetting(root, api);
    const downloads = mountDownloadsSetting(root, api);
    const agents = mountAgentsProfileSetting(root, api);
    const adBlock = mountAdBlockSetting(root, api);
    const sites = mountSitePermissionsSetting(root, api);
    const extensions = mountExtensionsSetting(root, api, openView);
    const bookmarks = mountBookmarkImportSetting(root, api);
    return {
      show() {
        defaultBrowser.show?.();
        outsideLinks.show?.();
        links.show?.();
        onStart.show?.();
        downloads.show?.();
        agents.show?.();
        adBlock.show?.();
        sites.show?.();
        extensions.show?.();
        bookmarks.show?.();
      },
    };
  },
};
