import type { AriadneBridge } from '../../ipc.ts';
import type { SettingsPart } from '../settings/settings-section.ts';
import { mountChoiceSetting } from './choice-setting.ts';

/**
 * Settings > Browser's choice of where web links open: Ariadne's own tabs or
 * the system browser.
 */
export function mountLinkTargetSetting(
  root: HTMLElement,
  api: Pick<AriadneBridge, 'getLinkTarget' | 'onLinkTarget' | 'setLinkTarget'>,
): SettingsPart {
  return mountChoiceSetting(root, {
    id: 'browser-link-target',
    heading: 'Links',
    label: 'Open web links in',
    choices: [
      { value: 'ariadne', text: 'Ariadne’s browser' },
      { value: 'system', text: 'Your default browser' },
    ],
    notes: {
      ariadne:
        'Web links you click in pages, tasks, mail, the assistant and Help open in a new tab of Ariadne’s browser. Signing in to mail accounts and AI tools still opens your default browser.',
      system:
        'Web links you click in pages, tasks, mail, the assistant and Help open in your computer’s default browser.',
    },
    get: () => api.getLinkTarget(),
    on: (listener) => api.onLinkTarget(listener),
    set: (target) => api.setLinkTarget(target),
  });
}
