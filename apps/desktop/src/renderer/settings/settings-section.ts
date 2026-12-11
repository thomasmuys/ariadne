import type { AriadneBridge } from '../../ipc.ts';
import type { CommandRegistry } from '../commands/registry.ts';

/**
 * The groups of the Settings sidebar, in the order they show. A new section
 * picks the group it fits; add a group only when none does.
 */
export const SETTINGS_GROUPS = [
  'General',
  'AI',
  'Apps',
  'Data',
  'Ariadne',
] as const;
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number];

/** What a section gets to draw itself and reach the rest of the window. */
export interface SettingsContext {
  readonly api: AriadneBridge;
  readonly commands: CommandRegistry;
  onError(error: unknown): void;
  /** Whether the host is connected now. */
  connected(): boolean;
  /**
   * Marks the section, and the Settings button, while something in it needs
   * the user (an update is ready, a backup failed). `undefined` clears it.
   */
  attention(reason: string | undefined): void;
  /** The section's title, which can take the keyboard back after a dialog. */
  readonly title: HTMLElement;
  /** Shows another section of Settings, such as `capture`. */
  open(section: string): void;
  /** Shows a main-area view by its name, such as `mail`. */
  openView(name: string): void;
}

/** A drawn section: what it does when shown or when the host comes and goes. */
export interface SettingsPart {
  /** Runs each time the section shows, to load what it shows. */
  show?(): void;
  /** Runs when the section or Settings is left: closes what it opened. */
  hide?(): void;
  setConnected?(connected: boolean): void;
}

/** One setting in a section, as the search at the top of Settings finds it. */
export interface SettingEntry {
  /** Its label, as the section shows it. */
  label: string;
  /** One short sentence on what it does. */
  help?: string;
  /** More words it is found by. */
  keywords?: readonly string[];
  /**
   * The id of the element search opens on: its control, or the heading or
   * holder of a group of controls. A setting whose element is missing or
   * hidden (not on this computer) is left out of the results.
   */
  anchor: string;
}

/**
 * One section of Settings, declared by the feature it belongs to and listed
 * once in `sections.ts`. Every setting the app has lives in a section.
 */
export interface SettingsSection {
  /** Its id in links and commands (`settings.<id>`); the pane is `settings-<id>`. */
  id: string;
  /** The sidebar row's text and the pane's title. */
  label: string;
  group: SettingsGroup;
  /** One sentence under the title on what the section holds. */
  description?: string;
  /** More words the palette and the Settings search find the section by. */
  keywords?: readonly string[];
  /** The settings in it that the Settings search finds on their own. */
  settings?: readonly SettingEntry[];
  /** Draws the section into its pane, once, when the window starts. */
  mount(root: HTMLElement, context: SettingsContext): SettingsPart | void;
}

/**
 * The sections in sidebar order: by group, then in the order listed. Empty
 * groups are left out.
 */
export function groupSections(
  sections: readonly SettingsSection[],
): { group: SettingsGroup; sections: SettingsSection[] }[] {
  return SETTINGS_GROUPS.map((group) => ({
    group,
    sections: sections.filter((section) => section.group === group),
  })).filter((entry) => entry.sections.length > 0);
}
