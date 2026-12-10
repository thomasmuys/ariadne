import type { HostConnectionState } from '../host-client.ts';
import type { AriadneBridge } from '../ipc.ts';
import type { CommandRegistry } from './commands/registry.ts';
import { createBackupPanel } from './backup-panel.ts';
import { createCapturePanel, windowPlatform } from './capture-panel.ts';
import { describeHostState } from './describe-state.ts';
import { $ } from './shell.ts';
import { createSettingsMenu } from './settings-menu.ts';
import { createThemePicker } from './theme-picker.ts';
import { createUpdatePanel } from './update-panel.ts';

export interface SidebarFooter {
  showHostState(state: HostConnectionState): void;
}

/**
 * The sidebar's footer: the host status as a dot and a word, and the Settings
 * popover with the theme, quick capture, backups, tips, the full status and
 * updates.
 */
export function createSidebarFooter(
  api: AriadneBridge,
  commands: CommandRegistry,
): SidebarFooter {
  const status = $('#host-status');
  const details = $('#host-details');
  const settings = createSettingsMenu({
    button: $<HTMLButtonElement>('#open-settings'),
    panel: $('#settings'),
  });
  commands.add({
    id: 'settings.open',
    title: 'Open Settings',
    keywords: ['preferences', 'options', 'backups', 'updates', 'capture'],
    run: () => settings.show(),
  });
  createThemePicker($('#theme'), api, commands);
  createCapturePanel({
    button: $<HTMLButtonElement>('#open-capture'),
    root: $('#capture-shortcut'),
    api,
    platform: windowPlatform(navigator.userAgent),
    onAttention: (reason) => settings.flag('capture', reason),
  });
  createBackupPanel({
    root: $('#backups'),
    api,
    settingsButton: $('#open-settings'),
    onAttention: (reason) => settings.flag('backups', reason),
  });
  createUpdatePanel($('#update'), api, (reason) =>
    settings.flag('update', reason),
  );

  return {
    showHostState(state) {
      const { word, label, tone } = describeHostState(state);
      status.textContent = word;
      status.title = label;
      status.dataset.tone = tone;
      details.textContent = label;
    },
  };
}
