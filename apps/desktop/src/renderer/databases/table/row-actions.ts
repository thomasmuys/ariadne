import type { Shell } from '../../shell.ts';

/*
 * What the table does to a row page itself (#996): rename it, as typing
 * its title on the page does, and move it to the trash with Undo.
 */

/** Stores a title typed for row `id` in a cell or the peek. */
export function renameRow(shell: Shell, id: string, title: string): void {
  const page = shell.pages.find((p) => p.id === id);
  if (!page || page.title === title) return;
  // The page list shows it at once; the save sends it with the others.
  page.title = title;
  shell.pendingRenames.set(id, title);
  shell.renderTree();
  shell.run(shell.saveAll());
}

/**
 * Moves row `id` to the trash, saying so with an Undo that puts it back.
 * Resolves once the page list no longer has it.
 */
export async function trashRow(shell: Shell, id: string): Promise<void> {
  const title = shell.pages.find((p) => p.id === id)?.title || 'Untitled';
  // The trash keeps what the host has: send the last edits and titles first.
  if (!(await shell.saveAll())) {
    throw new Error('Could not save the row; try again in a moment.');
  }
  const { deleted } = await shell.api.call('pages.delete', { id });
  for (const gone of deleted) shell.pendingRenames.delete(gone);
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
