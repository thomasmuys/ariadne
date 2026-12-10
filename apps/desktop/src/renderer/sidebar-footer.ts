import type { HostConnectionState } from '../host-client.ts';
import type { AriadneBridge } from '../ipc.ts';
import { describeHostState } from './describe-state.ts';
import { el } from './dom.ts';
import type { SettingsSection } from './settings/settings-section.ts';
import { $ } from './shell.ts';
import { createUpdatePanel } from './update-panel.ts';

export interface SidebarFooter {
  showHostState(state: HostConnectionState): void;
  /** Settings > About: the full host status, the build and its updates, tips. */
  readonly aboutSection: SettingsSection;
}

const TIPS = [
  'Drag pages to reorder or nest them. Alt + arrow keys work too.',
  'Type / in a page for headings, lists and more.',
  'Type [[ to link another page, and /task or a key like T-12 to mention a task.',
];

/**
 * The sidebar's footer: the host status as a dot and a word, and the button
 * that opens Settings. The status in full shows in Settings > About.
 */
export function createSidebarFooter(api: AriadneBridge): SidebarFooter {
  const status = $('#host-status');
  const details = el('p', {
    id: 'host-details',
    textContent: 'Starting the host…',
  });

  const aboutSection: SettingsSection = {
    id: 'about',
    label: 'About and updates',
    group: 'Ariadne',
    keywords: ['version', 'update', 'tips', 'status'],
    mount(root, { attention }) {
      const update = el('div', { id: 'update', hidden: true });
      const tips = el(
        'ul',
        { className: 'tips' },
        ...TIPS.map((tip) => el('li', { textContent: tip })),
      );
      root.append(
        details,
        update,
        el('h3', { className: 'settings-subhead', textContent: 'Tips' }),
        tips,
      );
      createUpdatePanel(update, api, attention);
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
