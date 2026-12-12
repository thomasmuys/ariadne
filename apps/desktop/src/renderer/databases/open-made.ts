import type { Page } from '@ariadne/contracts';
import type { Shell } from '../shell.ts';

/**
 * Opens database `made`, just copied or imported (#914), and says so in
 * `text` with an Undo (named `undoName`) that moves it to the trash.
 */
export async function openMade(
  shell: Shell,
  made: Page,
  text: string,
  undoName: string,
): Promise<void> {
  await shell.refresh();
  shell.showPages(made.id);
  await shell.openPage(made.id);
  shell.showNotice(text, {
    label: 'Undo',
    name: undoName,
    run: () =>
      shell.run(
        shell.api
          .call('pages.delete', { id: made.id })
          .then(() => shell.refresh()),
      ),
  });
}
