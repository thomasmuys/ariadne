import { MAX_DELETE_FILES, type ArchivedFile } from '@ariadne/contracts';
import type { ArchivedFileChoice } from '@ariadne/editor';
import type { AriadneBridge } from '../../ipc.ts';
import { deleteButton } from '../armed-button.ts';
import { button, el, keepingFocus } from '../dom.ts';
import { drawnState, holdRedraws } from '../hold-redraws.ts';
import { createEmptyState } from '../empty-state.ts';
import { errorText } from '../error-text.ts';
import { modalDialog, setOthersInert } from '../modal.ts';
import { archivedChoice, archivedName } from './archived-files.ts';
import { browseRow, pickRow } from './archive-rows.ts';
import { latestAnswer } from '../latest-answer.ts';

/** The palette command that opens the File archive. */
export const FILE_ARCHIVE_COMMAND = 'files.archive';

export interface FileArchiveOptions {
  api: Pick<AriadneBridge, 'call'>;
  /** Opens a stored file with the computer's own app. */
  openFile(file: { id: string; name: string }): void;
}

export interface FileArchive {
  readonly element: HTMLElement;
  /** Lists the archived files, to open or delete them for good. */
  browse(): void;
  /** Lists them to pick one to put back; undefined when the user cancels. */
  pick(): Promise<ArchivedFileChoice | undefined>;
}

/**
 * The File archive, in a modal dialog: stored files that no page, task or
 * kept version uses any more. Each can be opened, put back in a page (the
 * slash menu's Archived file) or deleted for good, which leaves nothing of
 * it in the workspace.
 */
export function createFileArchive(options: FileArchiveOptions): FileArchive {
  const { element, title, intro, rows, empty, tell, cancel, deleteAll } =
    archiveParts({ close: () => close(), deleteAll: () => deleteEverything() });
  /** The files as last listed; undefined while loading. */
  let files: ArchivedFile[] | undefined;
  /** Files being deleted: hidden until the host has answered. */
  const deleting = new Set<string>();
  let picking: ((chosen: ArchivedFileChoice | undefined) => void) | undefined;
  let opener: Element | null = null;
  /** Every open and close drops answers on their way. */
  const sessions = latestAnswer();
  /** Every load and delete drops lists on their way. */
  const loads = latestAnswer();
  /** What the rows show; a redraw waits while a Delete forever is armed. */
  const drawn = drawnState();
  const busy = holdRedraws(rows, () => draw());

  const shown = () => (files ?? []).filter((file) => !deleting.has(file.id));

  function draw(force = false): void {
    if (!force && busy()) return;
    const list = shown();
    // New rows take the focus from the old, and leaving a row asks for a
    // redraw: draw the rows only when they changed, or the two never stop.
    const ids = list.map((file) => file.id);
    if (force || drawn.changed([Boolean(picking), ids])) {
      keepingFocus(rows, () =>
        rows.replaceChildren(
          ...list.map((file) =>
            picking ? pickRow(file, choose) : browseRow(file, rowActions),
          ),
        ),
      );
    }
    empty.say(files === undefined ? LOADING : NOTHING);
    empty.show(list.length === 0);
    deleteAll.hidden = picking !== undefined || list.length < 2;
    // A deleted row took the focus with it.
    if (!element.contains(document.activeElement)) title.focus();
  }

  async function load(): Promise<void> {
    const asked = loads.ask();
    const opened = sessions.last();
    try {
      const listed = await options.api.call('files.archive');
      if (asked.stale() || opened.stale()) return;
      files = listed;
    } catch (error) {
      if (opened.stale()) return;
      files ??= [];
      tell(errorText(error), true);
    }
    draw();
  }

  async function remove(ids: string[], what: string, more = ''): Promise<void> {
    const opened = sessions.last();
    for (const id of ids) deleting.add(id);
    // A list on its way predates the delete.
    loads.drop();
    draw();
    try {
      const result = await options.api.call('files.deleteForever', { ids });
      if (!opened.stale())
        tell(`${deletedText(result, ids.length, what)} ${more}`.trim());
    } catch (error) {
      if (!opened.stale()) tell(errorText(error), true);
    } finally {
      for (const id of ids) deleting.delete(id);
      if (!opened.stale()) await load();
    }
  }

  const rowActions = {
    open: (file: ArchivedFile) =>
      options.openFile({ id: file.id, name: archivedName(file) }),
    remove: (file: ArchivedFile) => void remove([file.id], 'the file'),
  };

  function choose(file: ArchivedFile): void {
    const done = picking;
    picking = undefined;
    close();
    done?.(archivedChoice(file));
  }

  function deleteEverything(): void {
    // One call takes so many; the rest stay for the next press.
    const all = shown().map((file) => file.id);
    const ids = all.slice(0, MAX_DELETE_FILES);
    const left = all.length - ids.length;
    const more = left > 0 ? `${left} more are left: press again.` : '';
    if (ids.length > 0) void remove(ids, `${ids.length} files`, more);
  }

  function show(picks: boolean): void {
    opener = document.activeElement;
    sessions.drop();
    files = undefined;
    title.textContent = picks ? 'Put back a file' : 'File archive';
    intro.textContent = picks ? PICK_INTRO : BROWSE_INTRO;
    cancel.textContent = picks ? 'Cancel' : 'Close';
    tell('');
    element.hidden = false;
    setOthersInert(element, true);
    draw(true);
    title.focus();
    void load();
  }

  function close(): void {
    if (element.hidden) return;
    element.hidden = true;
    sessions.drop();
    setOthersInert(element, false);
    const done = picking;
    picking = undefined;
    done?.(undefined);
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  }

  return {
    element,
    browse() {
      close();
      show(false);
    },
    pick() {
      close();
      const chosen = new Promise<ArchivedFileChoice | undefined>((resolve) => {
        picking = resolve;
      });
      show(true);
      return chosen;
    },
  };
}

/** What a Delete forever did, in words. */
function deletedText(
  result: { deleted: string[]; compacted: boolean },
  asked: number,
  what: string,
): string {
  const parts = [
    result.deleted.length === asked
      ? `Deleted ${what} for good.`
      : 'Deleted the rest for good; files in use again were kept.',
  ];
  if (!result.compacted)
    parts.push(
      'The workspace could not be made smaller, as the disk may be full.',
    );
  return parts.join(' ');
}

const LOADING = 'Loading the archive…';
const NOTHING =
  'Nothing in the archive. A file you take out of every page, task and saved version shows up here.';
const BROWSE_INTRO =
  'Files no page, task or saved version uses any more. Put one back in a page with /archived, or delete it for good.';
const PICK_INTRO = 'Pick a file no page uses any more to put it back here.';

/**
 * The dialog's parts, hidden. Close, Escape and a click beside the dialog
 * run `close`; Delete all forever runs `deleteAll` on its second press.
 */
function archiveParts(on: { close(): void; deleteAll(): void }) {
  const title = el('h2', {
    className: 'dialog-title',
    id: 'file-archive-title',
    tabIndex: -1,
  });
  const intro = el('p', { className: 'file-archive-intro' });
  const rows = el('ul', { className: 'file-archive-list' });
  rows.setAttribute('aria-labelledby', title.id);
  const empty = createEmptyState({ text: '', hidden: true });
  const problem = el('p', { className: 'file-archive-problem' });
  problem.setAttribute('role', 'alert');
  const status = el('p', { className: 'visually-hidden' });
  status.setAttribute('role', 'status');
  const cancel = button('Close', () => on.close());
  const deleteAll = deleteButton(
    'every file in the archive',
    () => on.deleteAll(),
    'Delete all forever',
  );
  deleteAll.classList.add('danger');
  const element = modalDialog(
    title.id,
    title,
    intro,
    rows,
    empty.element,
    problem,
    el('div', { className: 'dialog-actions' }, deleteAll, cancel),
    status,
  );
  element.firstElementChild?.classList.add('file-archive');
  element.addEventListener('click', (event) => {
    if (event.target === element) on.close();
  });
  element.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    on.close();
  });
  /** Says what happened, or what went wrong, in the dialog. */
  const tell = (text: string, isProblem = false) => {
    problem.textContent = isProblem ? text : '';
    status.textContent = isProblem ? '' : text;
  };
  return { element, title, intro, rows, empty, tell, cancel, deleteAll };
}
