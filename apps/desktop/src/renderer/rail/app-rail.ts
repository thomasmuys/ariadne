import type { HostConnectionState } from '../../host-client.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { describeHostState } from '../describe-state.ts';
import { setIcon } from '../icons.ts';
import type { SettingsSection } from '../settings/settings-section.ts';
import { $ } from '../shell.ts';
import { createSidebarFooter } from '../sidebar-footer.ts';
import { createSidebarToggle } from '../sidebar-toggle.ts';

export interface AppRail {
  /** Opens Home (`HOME_VIEW`'s row). */
  readonly home: HTMLButtonElement;
  /** Opens Settings. */
  readonly settings: HTMLButtonElement;
  showHostState(state: HostConnectionState): void;
  /** Settings > About: the full host status, the build and its updates, tips. */
  readonly aboutSection: SettingsSection;
}

/**
 * The rail's own buttons (docs/design.md, Project rail): Home at the top,
 * Hide sidebar and Settings at the bottom, and the host's status dot above
 * Settings while the sidebar, which says it in words, is hidden. The
 * projects between them are `createProjectRail`'s. It also makes the
 * sidebar's footer, whose status it repeats, to keep `renderer.ts` short.
 */
export function createAppRail(api: AriadneBridge): AppRail {
  const footer = createSidebarFooter(api);
  createSidebarToggle({ button: $('#toggle-sidebar'), sidebar: $('#sidebar') });
  const home = $<HTMLButtonElement>('#open-home');
  const settings = $<HTMLButtonElement>('#open-settings');
  const status = $('#rail-host-status');
  setIcon(home, 'home', 'Home');
  setIcon(settings, 'settings', 'Settings');
  return {
    home,
    settings,
    aboutSection: footer.aboutSection,
    showHostState(state) {
      footer.showHostState(state);
      const { word, label, tone } = describeHostState(state);
      status.textContent = word;
      status.title = label;
      status.dataset.tone = tone;
    },
  };
}
