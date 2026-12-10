import type { Shell } from '../shell.ts';

/** The palette command that opens the sample's Start here page. */
export const OPEN_SAMPLE_COMMAND = 'sample.open';

/**
 * Adds "Open the sample content" to the palette, which Settings also runs
 * once the sample is added. Without sample content it says where to add it.
 */
export function addSampleCommand(shell: Shell): void {
  shell.commands.add({
    id: OPEN_SAMPLE_COMMAND,
    title: 'Open the sample content',
    keywords: ['demo', 'example', 'tour', 'start here'],
    enabled: () => shell.connected,
    run: () =>
      shell.run(
        shell.api.call('sample.get').then((sample) => {
          if (sample) shell.leaveForPage(sample.startPageId);
          else
            shell.showNotice(
              'There is no sample content. Add it from Get started on Home, or in Settings › Sample content.',
            );
        }),
      ),
  });
}
