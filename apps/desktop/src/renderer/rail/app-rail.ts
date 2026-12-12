import type { HostConnectionState } from '../../host-client.ts';
import { createAboutSection } from '../about-section.ts';
import { setIcon } from '../icons.ts';
import type { SettingsSection } from '../settings/settings-section.ts';
import type { SettingsNeed } from '../settings/settings-view.ts';
import { $, type Shell } from '../shell.ts';
import { createAppStatus } from './app-status.ts';
import { createTitleBar, type TitleBar } from '../title-bar/title-bar.ts';

export interface AppRail {
  /** Opens Home (`HOME_VIEW`'s row). */
  readonly home: HTMLButtonElement;
  /** Opens Settings. */
  readonly settings: HTMLButtonElement;
  showHostState(state: HostConnectionState): void;
  /** Lists what in Settings needs the user in the status icon's panel. */
  showNeeds(needs: readonly SettingsNeed[]): void;
  /** Settings > Updates: the full host status, the build and its updates. */
  readonly aboutSection: SettingsSection;
  /** The slim title bar above the rail and the views. */
  readonly titleBar: TitleBar;
}

/**
 * The rail's own buttons (docs/design.md, Project rail): Home at the top,
 * then at the bottom the app's status icon and Settings. The
 * projects between them are `createProjectRail`'s. It also makes Settings >
 * Updates, which tells the host's status in full, to keep `renderer.ts`
 * short. `openSettings` opens Settings on a section.
 */
export function createAppRail(
  shell: Shell,
  openSettings: (id: string) => void,
): AppRail {
  const about = createAboutSection(shell.api);
  const titleBar = createTitleBar({
    root: $('#title-bar'),
    sidebar: $('#sidebar'),
    shell,
  });
  const home = $<HTMLButtonElement>('#open-home');
  const settings = $<HTMLButtonElement>('#open-settings');
  setIcon(home, 'home', 'Home');
  setIcon(settings, 'settings', 'Settings');
  const status = createAppStatus({
    button: $<HTMLButtonElement>('#app-status'),
    panel: $('#app-status-panel'),
    openSettings,
    readResources: () => shell.api.resources(),
  });
  return {
    home,
    settings,
    aboutSection: about.section,
    titleBar,
    showHostState(state) {
      about.showHostState(state);
      status.showHostState(state);
    },
    showNeeds: status.showNeeds,
  };
}
