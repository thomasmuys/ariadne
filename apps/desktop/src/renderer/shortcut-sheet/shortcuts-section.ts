import { el } from '../dom.ts';
import { keyLabel } from '../commands/registry.ts';
import type { SettingsSection } from '../settings/settings-section.ts';
import { isMac } from '../shell.ts';
import { createShortcutSheet } from './shortcut-sheet.ts';

/**
 * Settings > Keyboard shortcuts: opens the sheet that Ctrl+/ also opens.
 * The sheet's quick capture line leads back to Settings, where that hotkey
 * is changed.
 */
export const shortcutsSection: SettingsSection = {
  id: 'shortcuts',
  label: 'Keyboard shortcuts',
  group: 'General',
  keywords: ['keys', 'hotkeys', 'keyboard'],
  settings: [
    {
      label: 'Show every shortcut',
      help: 'The sheet of every key, also on Ctrl+/.',
      keywords: ['keys', 'cheat sheet'],
      anchor: 'open-shortcuts',
    },
  ],
  mount(root, { api, commands, open }) {
    const mac = isMac();
    const sheet = createShortcutSheet({
      commands,
      api,
      mac,
      changeCapture() {
        open('capture');
        const change = document.querySelector<HTMLElement>(
          '#capture-shortcut:not([hidden]) button',
        );
        (
          change ?? document.querySelector<HTMLElement>('#open-capture')
        )?.focus();
      },
    });
    document.body.append(sheet.element);
    const show = el(
      'button',
      { id: 'open-shortcuts', type: 'button' },
      el('span', { textContent: 'Show every shortcut' }),
      ' ',
      el('kbd', { textContent: keyLabel('/', mac) }),
    );
    show.addEventListener('click', () => sheet.show(show));
    root.append(show);
  },
};
