import {
  siteOf,
  type BrowserAction,
  type BrowserState,
} from '../../browser-tabs/browser-state.ts';
import type { Command } from '../commands/registry.ts';
import { activeTab, tabLabel } from './tab-display.ts';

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
  const keywords = ['mute', 'sound', 'audio', 'volume', 'silence', 'quiet'];
  const command = (id: string, muted: boolean, label: string): Command => ({
    id: `browser.${muted ? 'mute' : 'unmute'}:${id}`,
    title: `${muted ? 'Mute' : 'Unmute'} tab: ${label}`,
    // "mute" finds the muted ones too, to turn them on again.
    keywords,
    run: () => act({ type: muted ? 'mute' : 'unmute', id }),
  });
  const playing = state.tabs.filter((tab) => tab.audible && !tab.muted);
  const muted = state.tabs.filter((tab) => tab.muted);
  const commands = [
    ...playing
      .slice(0, MAX_SOUND_COMMANDS)
      .map((tab) => command(tab.id, true, tabLabel(tab))),
    ...muted
      .slice(0, MAX_SOUND_COMMANDS)
      .map((tab) => command(tab.id, false, tabLabel(tab))),
  ];
  const tab = activeTab(state);
  const site = tab && siteOf(tab.url);
  if (tab && site) {
    const type = tab.siteMuted ? 'unmute-site' : 'mute-site';
    commands.push({
      id: `browser.${type}:${tab.id}:${site}`,
      title: tab.siteMuted ? 'Unmute this site' : 'Mute this site',
      keywords,
      run: () => act({ type, id: tab.id, site }),
    });
  }
  return commands;
}
