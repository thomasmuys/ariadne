import { assistantSection } from '../ai-settings.ts';
import { backgroundSection } from '../background/background-section.ts';
import { backupsSection } from '../backup-panel.ts';
import { browserSection } from '../browser/browser-section.ts';
import { calendarsSection } from '../calendars/calendars-section.ts';
import { captureSection } from '../capture-panel.ts';
import { diagnosticsSection } from '../diagnostics/diagnostics-section.ts';
import { folderSearchSection } from '../folder-search/folder-search-section.ts';
import { helpSection } from '../help/help-section.ts';
import { identitiesSection } from '../identities/identities-section.ts';
import { tipsSection } from '../tips/tips-section.ts';
import { mailSection } from '../mail/mail-section.ts';
import { notificationsSection } from '../runs/notice-setting.ts';
import { agentsSection } from '../runs/queue-limit.ts';
import { sampleSection } from '../sample/sample-section.ts';
import { shortcutsSection } from '../shortcut-sheet/shortcuts-section.ts';
import { appearanceSection } from '../theme-picker.ts';
import { usageSection } from '../usage/usage-section.ts';
import { whatsNewSection } from '../whats-new/whats-new-section.ts';
import type { SettingsSection } from './settings-section.ts';

/**
 * Every section of Settings, each declared by its feature. Within a group
 * they show in this order. A new setting goes in its feature's section, or
 * a new section here: never a menu or popover of its own (AGENTS.md).
 * Updates comes last and is the sidebar footer's, which knows the host status.
 * Projects (General, last) needs the window's projects, so the window adds
 * it at start, beside About (`renderer.ts`).
 */
export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  appearanceSection,
  backgroundSection,
  notificationsSection,
  captureSection,
  shortcutsSection,
  assistantSection,
  identitiesSection,
  agentsSection,
  usageSection,
  browserSection,
  mailSection,
  calendarsSection,
  backupsSection,
  folderSearchSection,
  sampleSection,
  helpSection,
  tipsSection,
  whatsNewSection,
  diagnosticsSection,
];
