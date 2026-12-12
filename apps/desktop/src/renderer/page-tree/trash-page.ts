import type { PageCopyUndo } from '@ariadne/contracts';
import type { Shell } from '../shell.ts';
import { withLocalTitle } from './local-title.ts';

/**
 * Moves page `id` and its subpages to the trash, for the page tree and a
 * database's table alike. The trash keeps what the host has, so the last
 * edits and titles are sent first; open sessions of what went are dropped,
 * and the page closes if it was open. Resolves with the title it had and
 * the ids that went; the caller refreshes the page list and says so.
 */
export async function trashPage(
  shell: Shell,
  id: string,
  undo?: PageCopyUndo,
): Promise<{ title: string; deleted: string[] }> {
  const page = shell.pages.find((p) => p.id === id);
  const title = (page && withLocalTitle(shell, page).title) || 'Untitled';
  if (!(await shell.saveAll())) {
    throw new Error('Could not save the page; try again in a moment.');
  }
  const { deleted } = undo
    ? await shell.api.call('pages.undoDuplicate', { id, undo })
    : await shell.api.call('pages.delete', { id });
  await forgetTrashed(shell, deleted);
  return { title, deleted };
}

/**
 * After pages `deleted` went to the trash: drops their renames and open
 * sessions, and closes the page shown if it went. Shared with a database's
 * rows moved to the trash together (#998).
 */
export async function forgetTrashed(
  shell: Shell,
  deleted: readonly string[],
): Promise<void> {
  const gone = new Set(deleted);
  for (const id of gone) shell.pendingRenames.delete(id);
  for (const session of shell.unsaved) {
    if (gone.has(session.id)) shell.dropSession(session);
  }
  if (shell.current && gone.has(shell.current.id)) {
    await shell.closePage(false);
  }
}
