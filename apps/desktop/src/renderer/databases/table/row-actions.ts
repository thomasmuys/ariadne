import { trashPage } from '../../page-tree/trash-page.ts';
import type { Shell } from '../../shell.ts';

/*
 * What the table does to a row page itself (#996): rename it, as typing
 * its title on the page does, and move it to the trash with Undo.
 */

/** How long the peek waits after the last key before saving a title. */
const SAVE_AFTER_MS = 400;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Stores a title typed for row `id` in a cell or the peek. The page list
 * shows it at once; the save sends it with the others, right away or, while
 * the peek's title is being typed (`soon`), once the keys stop, as the
 * page's own title does.
 */
export function renameRow(
  shell: Shell,
  id: string,
  title: string,
  { soon = false } = {},
): void {
  const page = shell.pages.find((p) => p.id === id);
  if (!page || page.title === title) return;
  page.title = title;
  shell.pendingRenames.set(id, title);
  shell.renderTree();
  clearTimeout(saveTimer);
  if (soon)
    saveTimer = setTimeout(() => shell.run(shell.saveAll()), SAVE_AFTER_MS);
  else shell.run(shell.saveAll());
}

/**
 * Moves row `id` to the trash, saying so with an Undo that puts it back.
 * Resolves once the page list no longer has it.
 */
export async function trashRow(shell: Shell, id: string): Promise<void> {
  const { title } = await trashPage(shell, id);
  await shell.refresh();
  shell.showNotice(`Moved “${title}” to the trash.`, {
    label: 'Undo',
    name: `Undo deleting ${title}`,
    run: () =>
      shell.run(
        shell.api.call('pages.untrash', { id }).then(() => shell.refresh()),
      ),
  });
}
