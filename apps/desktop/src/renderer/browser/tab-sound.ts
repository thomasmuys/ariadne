import type {
  BrowserAction,
  BrowserState,
} from '../../browser-tabs/browser-state.ts';
import type { Command } from '../commands/registry.ts';
import { tabLabel } from './tab-display.ts';

/** Most tabs of each kind (playing, muted) the commands name. */
const MAX_SOUND_COMMANDS = 5;

/**
 * Ctrl+K commands for the window's tabs that make sound: Mute tab for each
 * one playing sound, Unmute tab for each muted one, named by their titles,
 * so typing "mute" finds the noisy tab wherever the user is.
 */
export function tabSoundCommands(
  state: BrowserState | undefined,
  act: (action: BrowserAction) => void,
): Command[] {
  if (!state) return [];
  const command = (id: string, muted: boolean, label: string): Command => ({
    id: `browser.${muted ? 'mute' : 'unmute'}:${id}`,
    title: `${muted ? 'Mute' : 'Unmute'} tab: ${label}`,
    // "mute" finds the muted ones too, to turn them on again.
    keywords: ['mute', 'sound', 'audio', 'volume', 'silence', 'quiet'],
    run: () => act({ type: muted ? 'mute' : 'unmute', id }),
  });
  const playing = state.tabs.filter((tab) => tab.audible && !tab.muted);
  const muted = state.tabs.filter((tab) => tab.muted);
  return [
    ...playing
      .slice(0, MAX_SOUND_COMMANDS)
      .map((tab) => command(tab.id, true, tabLabel(tab))),
    ...muted
      .slice(0, MAX_SOUND_COMMANDS)
      .map((tab) => command(tab.id, false, tabLabel(tab))),
  ];
}
