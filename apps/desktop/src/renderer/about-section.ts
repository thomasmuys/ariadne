import type { HostConnectionState } from '../host-client.ts';
import type { AriadneBridge } from '../ipc.ts';
import { describeHostState } from './describe-state.ts';
import { button, el } from './dom.ts';
import type { SettingsSection } from './settings/settings-section.ts';
import { createUpdatePanel } from './update-panel.ts';
import { createUpdateChanges } from './whats-new/update-changes.ts';

export interface AboutSection {
  /** Writes the host's status in full under Settings > Updates. */
  showHostState(state: HostConnectionState): void;
  /** Settings > Updates: the full host status, the build and its updates. */
  readonly section: SettingsSection;
}

/**
 * Settings > Updates: the host's status in full, the build and its updates,
 * and what changed. The rail's status icon says the status in short.
 */
export function createAboutSection(api: AriadneBridge): AboutSection {
  const details = el('p', {
    id: 'host-details',
    textContent: 'Starting the host…',
  });

  const section: SettingsSection = {
    id: 'about',
    label: 'Updates',
    group: 'Ariadne',
    keywords: ['about', 'version', 'update', 'status'],
    mount(root, { attention, open }) {
      const update = el('div', { id: 'update', hidden: true });
      const whatsNew = button("See what's new", () => open('whats-new'), {
        id: 'open-whats-new',
      });
      const changes = el('section', { id: 'update-changes' });
      root.append(details, update, changes, whatsNew);
      createUpdatePanel(update, api, attention);
      return createUpdateChanges(changes, api);
    },
  };

  return {
    section,
    showHostState(state) {
      details.textContent = describeHostState(state).label;
    },
  };
}
