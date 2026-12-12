import {
  type BackupStatus,
  MAX_BACKED_UP_SHARED_FILES,
  sizeLabel,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { el } from './dom.ts';
import { errorText } from './error-text.ts';
import { versionTime } from './history.ts';
import { latestAnswer } from './latest-answer.ts';

/** The most project names a line lists before "and N more". */
const MAX_NAMES = 3;

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`;

/** `Game`, `Game and Book`, `Game, Book, Notes and 2 more`. */
function names(list: readonly string[]): string {
  const shown = list.slice(0, MAX_NAMES);
  const more = list.length - shown.length;
  if (more > 0) return `${shown.join(', ')} and ${more} more`;
  if (shown.length <= 1) return shown.join('');
  return `${shown.slice(0, -1).join(', ')} and ${shown.at(-1) ?? ''}`;
}

/**
 * What the newest backup holds besides the workspace (#1078): the shared
 * files it took, the folders it could not find and the files it could not
 * read, one sentence each; none before the first backup with them on.
 */
export function sharedFilesText({ sharedFiles }: BackupStatus): string[] {
  if (!sharedFiles.on)
    return [
      'New backups leave shared files out; backups already made keep theirs.',
    ];
  const last = sharedFiles.last;
  if (last === null) return [];
  const lines = [
    last.folders === 0
      ? 'The last backup holds the workspace. No project’s shared folder was there to add.'
      : `The last backup holds the workspace and ${plural(last.folders, 'shared folder', 'shared folders')}: ${plural(last.files, 'file', 'files')}, ${sizeLabel(last.bytes)}.`,
  ];
  if (last.missing.length > 0)
    lines.push(
      `Not found, so not in it: the shared ${last.missing.length === 1 ? 'folder' : 'folders'} of ${names(last.missing)}.`,
    );
  if (last.unread > 0)
    lines.push(
      `${plural(last.unread, 'file', 'files')} could not be read (open in another app, not allowed, or past ${MAX_BACKED_UP_SHARED_FILES.toLocaleString()} files) and ${last.unread === 1 ? 'is' : 'are'} not in it.`,
    );
  return lines;
}

/** What the last restore put back in the shared folders, or ''. */
export function restoredText(
  { sharedFiles }: BackupStatus,
  now = new Date(),
): string {
  const restored = sharedFiles.restored;
  if (restored === null) return '';
  const parts = [
    `Last restore (${versionTime(restored.at, now)}): put back ${plural(restored.files, 'shared file', 'shared files')}.`,
  ];
  if (restored.failed > 0)
    parts.push(
      `${plural(restored.failed, 'file', 'files')} could not be written.`,
    );
  if (restored.keptIn !== null)
    parts.push(
      'The files it replaced are kept with the copies from before a restore.',
    );
  return parts.join(' ');
}

/**
 * Settings › Backups › Shared files: the Back up shared files switch and
 * what the newest backup and the last restore did with shared files. Hidden
 * until a backup folder is chosen; the backup panel hands it each status.
 */
export function createBackupSharedFiles(api: Pick<AriadneBridge, 'call'>): {
  element: HTMLElement;
  update: (status: BackupStatus) => void;
  /** Settings hid the section: a late answer is dropped. */
  close: () => void;
} {
  const input = el('input', {
    type: 'checkbox',
    id: 'backup-shared-files-switch',
    checked: true,
    disabled: true,
  });
  const lines = el('div', { className: 'backup-shared-lines' });
  const error = el('p', { className: 'backup-error', hidden: true });
  error.setAttribute('role', 'alert');
  const announcer = el('p', { className: 'visually-hidden' });
  announcer.setAttribute('role', 'status');
  const element = el(
    'div',
    { className: 'backup-shared-files', hidden: true },
    el('h3', {
      className: 'settings-subhead',
      id: 'backup-shared-files',
      textContent: 'Shared files',
    }),
    el('label', { className: 'setting-check' }, input, 'Back up shared files'),
    lines,
    error,
    announcer,
  );
  /** The last status the panel showed. */
  let shown: BackupStatus | undefined;
  /** The switch as last set, until the host answers. */
  let pending: boolean | undefined;
  const answers = latestAnswer();

  function update(status: BackupStatus): void {
    shown = status;
    element.hidden = status.folder === null;
    input.disabled = false;
    input.checked = pending ?? status.sharedFiles.on;
    const restored = restoredText(status);
    lines.replaceChildren(
      ...[...sharedFilesText(status), ...(restored ? [restored] : [])].map(
        (text) => el('p', { textContent: text }),
      ),
    );
  }

  input.addEventListener('change', () => {
    const on = input.checked;
    pending = on;
    error.hidden = true;
    const asked = answers.ask();
    api.call('backups.setSharedFiles', { on }).then(
      (next) => {
        if (asked.stale()) return;
        pending = undefined;
        update(next);
        announcer.textContent = on
          ? 'Backups take shared files from the next one on.'
          : 'Backups leave shared files out from the next one on.';
      },
      (reason: unknown) => {
        if (asked.stale()) return;
        pending = undefined;
        if (shown) update(shown);
        error.textContent = errorText(reason);
        error.hidden = false;
      },
    );
  });
  function close(): void {
    answers.drop();
    pending = undefined;
  }
  return { element, update, close };
}
