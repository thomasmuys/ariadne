import type { HostConnectionState } from '../host-client.ts';
import type { AriadneBridge } from '../ipc.ts';
import { describeHostState } from './describe-state.ts';
import { button, el } from './dom.ts';
import type { SettingsSection } from './settings/settings-section.ts';
import { $ } from './shell.ts';
import { createUpdatePanel } from './update-panel.ts';
import { createUpdateChanges } from './whats-new/update-changes.ts';

export interface SidebarFooter {
  showHostState(state: HostConnectionState): void;
  /** Settings > Updates: the full host status, the build and its updates. */
  readonly aboutSection: SettingsSection;
}

/**
 * The sidebar's footer: the host status as a dot and a word, and the button
 * that opens Settings. The status in full shows in Settings > Updates.
 */
export function createSidebarFooter(api: AriadneBridge): SidebarFooter {
  const status = $('#host-status');
  const details = el('p', {
    id: 'host-details',
    textContent: 'Starting the host…',
  });

  const aboutSection: SettingsSection = {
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
      changes.setAttribute('aria-label', 'What the update brings');
      root.append(details, update, changes, whatsNew);
      createUpdatePanel(update, api, attention);
      createUpdateChanges(changes, api);
    },
  };

  return {
    aboutSection,
    showHostState(state) {
      const { word, label, tone } = describeHostState(state);
      status.textContent = word;
      status.title = label;
      status.dataset.tone = tone;
      details.textContent = label;
    },
  };
}
