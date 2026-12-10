import type { SettingsSection } from '../settings/settings-section.ts';
import { createSampleControl } from './sample-control.ts';
import { OPEN_SAMPLE_COMMAND } from './sample-command.ts';

/** Settings > Sample content: add the demo project, or remove it in one step. */
export const sampleSection: SettingsSection = {
  id: 'sample',
  label: 'Sample content',
  group: 'Data',
  description:
    'A small demo project to explore Ariadne with, kept apart from your own work.',
  keywords: ['demo', 'example', 'tour', 'remove', 'try'],
  mount(root, context) {
    const control = createSampleControl({
      api: context.api,
      openStart: () => context.commands.run(OPEN_SAMPLE_COMMAND),
      onError: context.onError,
    });
    root.append(control.element);
    return { show: () => control.refresh() };
  },
};
