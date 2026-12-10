import type { HostConnectionState } from '../host-client.ts';
import type { AriadneBridge } from '../ipc.ts';
import { createAiSettings } from './ai-settings.ts';
import { keyLabel, type CommandRegistry } from './commands/registry.ts';
import { createBackupPanel } from './backup-panel.ts';
import { createCapturePanel, windowPlatform } from './capture-panel.ts';
import { describeHostState } from './describe-state.ts';
import { createNoticeSetting } from './runs/notice-setting.ts';
import { createSettingsMenu, type SettingsMenu } from './settings-menu.ts';
import { $, isMac } from './shell.ts';
import { createShortcutSheet } from './shortcut-sheet/shortcut-sheet.ts';
import { createThemePicker } from './theme-picker.ts';
import { createUpdatePanel } from './update-panel.ts';

export interface SidebarFooter {
  showHostState(state: HostConnectionState): void;
}

/**
 * The sidebar's footer: the host status as a dot and a word, and the Settings
 * popover with the theme, notifications, quick capture, AI keys, backups,
 * tips, the full status and updates.
 */
export function createSidebarFooter(
  api: AriadneBridge,
  commands: CommandRegistry,
  onError: (error: unknown) => void,
): SidebarFooter {
  const status = $('#host-status');
  const details = $('#host-details');
  const ai = createAiSettings({ root: $('#ai-settings'), api, onError });
  const settings = createSettingsMenu({
    button: $<HTMLButtonElement>('#open-settings'),
    panel: $('#settings'),
    // Keys are kept by the host, so it says which providers have one.
    onShow: () => void ai.refresh(),
  });
  commands.add({
    id: 'settings.open',
    title: 'Open Settings',
    keywords: [
      'preferences',
      'options',
      'backups',
      'updates',
      'capture',
      'ai',
      'keys',
    ],
    run: () => showSettings(settings),
  });
  createThemePicker($('#theme'), api, commands);
  createNoticeSetting($('#notifications'), api);
  addShortcutSheet(api, commands, settings);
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

/**
 * The keyboard shortcut sheet, opened by Ctrl+/ and from Settings. Its quick
 * capture line leads back to Settings, where that hotkey is changed.
 */
function addShortcutSheet(
  api: AriadneBridge,
  commands: CommandRegistry,
  settings: SettingsMenu,
): void {
  const mac = isMac();
  const sheet = createShortcutSheet({
    commands,
    api,
    mac,
    changeCapture() {
      showSettings(settings);
      const change = document.querySelector<HTMLElement>(
        '#capture-shortcut:not([hidden]) button',
      );
      (change ?? $('#open-capture')).focus();
    },
  });
  document.body.append(sheet.element);
  const open = $<HTMLButtonElement>('#open-shortcuts');
  const kbd = open.querySelector('kbd');
  if (kbd) kbd.textContent = keyLabel('/', mac);
  open.addEventListener('click', () => {
    settings.hide(false);
    // The Settings popover is closed; the keyboard goes back to its button.
    sheet.show($('#open-settings'));
  });
}

/** Opens Settings, first bringing back a hidden sidebar, where it lives. */
function showSettings(settings: SettingsMenu): void {
  if (document.body.classList.contains('sidebar-collapsed')) {
    $('#toggle-sidebar').click();
  }
  settings.show();
}
