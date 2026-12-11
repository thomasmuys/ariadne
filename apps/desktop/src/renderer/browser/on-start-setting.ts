import type { AriadneBridge } from '../../ipc.ts';
import type { SettingsPart } from '../settings/settings-section.ts';
import { mountChoiceSetting } from './choice-setting.ts';

/**
 * Settings > Browser's choice of what the browser shows when Ariadne
 * starts: the tabs it had, or a new tab after the pinned ones.
 */
export function mountOnStartSetting(
  root: HTMLElement,
  api: Pick<AriadneBridge, 'getOnStart' | 'onOnStart' | 'setOnStart'>,
): SettingsPart {
  return mountChoiceSetting(root, {
    id: 'browser-on-start',
    heading: 'Tabs at start',
    label: 'On start',
    choices: [
      { value: 'continue', text: 'Continue where you left off' },
      { value: 'new-tab', text: 'Open a new tab' },
    ],
    notes: {
      continue:
        'When Ariadne starts again, after an update or a crash too, every tab comes back in its profile and place, with its back and forward pages. Tabs sleep until you show them; agents’ tabs don’t come back.',
      'new-tab':
        'When Ariadne starts again, only your pinned tabs come back, and a new tab opens after them.',
    },
    get: () => api.getOnStart(),
    on: (listener) => api.onOnStart(listener),
    set: (choice) => api.setOnStart(choice),
  });
}
