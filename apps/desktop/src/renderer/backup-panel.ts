import {
  type Backup,
  type BackupEncryption,
  type BackupStatus,
  KEPT_BACKUPS,
  KEPT_SET_ASIDE,
  sizeLabel,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { createBackupEncryption } from './backup-encryption.ts';
import { createBackupSharedFiles } from './backup-shared-files.ts';
import { button, el } from './dom.ts';
import { errorText } from './error-text.ts';
import { followHost, type FollowHostApi } from './follow-host.ts';
import { versionTime } from './history.ts';
import { modalDialog, setOthersInert } from './modal.ts';
import { createPicker, Picker } from './picker/picker.ts';
import { holdWhilePressed } from './press-guard.ts';
import type { SettingsSection } from './settings/settings-section.ts';
import { latestAnswer } from './latest-answer.ts';

type BackupPanelApi = Pick<
  AriadneBridge,
  | 'call'
  | 'pickBackupFolder'
  | 'restoreBackup'
  | 'openSetAsideFolder'
  | 'setBackupPassphrase'
> &
  FollowHostApi;

export interface BackupPanelOptions {
  /** Where the Backups setting is drawn, in Settings. */
  root: HTMLElement;
  api: BackupPanelApi;
  /** Asks before a restore (`createRestoreDialog`). */
  dialog: RestoreDialog;
  /** Hears when backups need the user (one failed), for the Settings button. */
  onAttention: (reason: string | undefined) => void;
  /** Hears every status the panel shows. */
  onStatus?: (status: BackupStatus) => void;
}

/** The status line: when the last backup ran, or that one runs now. */
export function lastBackupText(status: BackupStatus, now = new Date()): string {
  if (status.running) return 'Backing up…';
  const newest = status.backups[0];
  return newest
    ? `Last backup: ${versionTime(newest.at, now)}`
    : 'No backup yet.';
}

/**
 * How many copies from before a restore are kept and their size, or '' when
 * there are none.
 */
export function setAsideText({ setAside }: BackupStatus): string {
  if (setAside.count === 0) return '';
  const copies = setAside.count === 1 ? '1 copy' : `${setAside.count} copies`;
  return `${copies} from before a restore, ${sizeLabel(setAside.bytes)}. Ariadne keeps the copies from the last ${KEPT_SET_ASIDE} restores.`;
}

/** What the Settings button says while backups need the user. */
export function backupAttention(
  status: BackupStatus | undefined,
): string | undefined {
  if (status?.encryption === 'locked') return 'Backups need the passphrase.';
  return status?.problem ? 'A backup failed.' : undefined;
}

/**
 * Backups in Settings: the folder they go to, when the last one ran, Back up
 * now, and restoring one after a confirmation. The host backs up on its own
 * once a day; this only shows it and starts the rest.
 */
export function createBackupPanel({
  root,
  api,
  dialog,
  onAttention,
  onStatus,
}: BackupPanelOptions): void {
  let status: BackupStatus | undefined;
  /** Answers to older status requests are dropped. */
  const statuses = latestAnswer();
  let busy = false;
  /** Why the last button's work failed. */
  let message = '';
  /** Why the status could not be loaded; cleared by the next answer. */
  let loadProblem = '';
  /** The backup picked in the restore list, kept across redraws. */
  let chosen: string | undefined;
  const announcer = statusLineAfter(root);
  const guard = holdWhilePressed(root, render);
  /** A redraw waits until the backup list loses focus. */
  let stale = false;
  root.addEventListener('focusout', () => {
    if (stale) setTimeout(render);
  });

  function apply(next: BackupStatus): void {
    statuses.drop();
    status = next;
    loadProblem = '';
    onAttention(backupAttention(next));
    onStatus?.(next);
    render();
  }

  function refresh(): void {
    const asked = statuses.ask();
    api.call('backups.status').then(
      (next) => {
        if (!asked.stale()) apply(next);
      },
      (error: unknown) => {
        if (!asked.stale()) loadFailed(error);
      },
    );
  }

  function loadFailed(error: unknown): void {
    loadProblem = errorText(error);
    render();
  }

  function act(
    work: () => Promise<BackupStatus | null | void>,
    done: string,
  ): void {
    if (busy) return;
    busy = true;
    message = '';
    render();
    work()
      .then(
        (next) => {
          if (!next) return;
          apply(next);
          announcer.textContent = done;
        },
        (error: unknown) => {
          message = errorText(error);
        },
      )
      .finally(() => {
        busy = false;
        render();
      });
  }

  const chooseFolder = () =>
    act(async () => {
      const folder = await api.pickBackupFolder();
      return folder ? api.call('backups.setFolder', { folder }) : null;
    }, 'Backups now go to the chosen folder.');
  const backUpNow = () =>
    act(() => api.call('backups.run'), 'Backed up the workspace.');
  const showCopies = () => act(() => api.openSetAsideFolder(), '');

  function render(): void {
    if (guard.held()) return;
    // Replacing the list would close its menu under the user: wait for them.
    const active = document.activeElement;
    if (active instanceof Picker && root.contains(active)) {
      stale = true;
      return;
    }
    stale = false;
    replaceKeepingFocus(root, parts());
  }

  function parts(): HTMLElement[] {
    const error = errorLine(message || loadProblem);
    if (!status?.folder) {
      return [
        introLine(),
        action('choose', 'Choose folder…', chooseFolder, busy),
        error,
      ];
    }
    const { setAsideFolder: setAside, encryption } = status;
    return [
      ...folderLines(status.folder, status),
      el(
        'div',
        { className: 'backup-actions' },
        action('run', 'Back up now', backUpNow, busy || status.running),
        action('choose', 'Change folder…', chooseFolder, busy),
      ),
      ...restoreRow({
        backups: status.backups,
        chosen,
        busy,
        onChoose: (name) => (chosen = name),
        onRestore: (backup) => dialog.open(backup, { setAside, encryption }),
      }),
      ...setAsideRow(status, showCopies, busy),
      error,
    ];
  }

  render();
  followHost(api, {
    load: refresh,
    events: ['backups.changed'],
    onError: loadFailed,
  });
}

/** The backup folder, when the last backup ran and why it failed. */
function folderLines(folder: string, status: BackupStatus): HTMLElement[] {
  return [
    el('p', { className: 'backup-folder', textContent: folder, title: folder }),
    el('p', { textContent: lastBackupText(status) }),
    errorLine(status.problem ?? ''),
  ];
}

/** The copies from before a restore and Show copies; nothing when there are none. */
function setAsideRow(
  status: BackupStatus,
  onShow: () => void,
  busy: boolean,
): HTMLElement[] {
  const text = setAsideText(status);
  if (!text) return [];
  return [
    el(
      'div',
      { className: 'backup-set-aside' },
      el('p', { textContent: text }),
      action('show-copies', 'Show copies', onShow, busy),
    ),
  ];
}

/** A hidden line after `element` that screen readers announce. */
function statusLineAfter(element: HTMLElement): HTMLParagraphElement {
  const line = el('p', { className: 'visually-hidden' });
  line.setAttribute('role', 'status');
  element.after(line);
  return line;
}

/** What backups do, before a folder is chosen. */
function introLine(): HTMLParagraphElement {
  return el('p', {
    textContent: `Copy the workspace and each project’s shared files to a folder once a day, such as one on a NAS. The last ${KEPT_BACKUPS} days are kept. Calendar links stay on this computer, since each one reads a calendar.`,
  });
}

/**
 * Replaces `root`'s children, putting focus back on the new control with the
 * same `data-key` as the one that had it.
 */
function replaceKeepingFocus(root: HTMLElement, children: HTMLElement[]): void {
  const focused = (document.activeElement as HTMLElement | null)?.dataset.key;
  root.replaceChildren(...children);
  if (focused) {
    root.querySelector<HTMLElement>(`[data-key="${focused}"]`)?.focus();
  }
}

/** A line that says what went wrong; hidden while there is nothing to say. */
function errorLine(text: string): HTMLParagraphElement {
  const line = el('p', { className: 'backup-error', textContent: text });
  line.hidden = !text;
  return line;
}

/** A small button that keeps its place for focus across redraws (`key`). */
function action(
  key: string,
  text: string,
  onClick: () => void,
  disabled: boolean,
): HTMLButtonElement {
  const element = button(text, onClick, { className: 'small', disabled });
  element.dataset.key = key;
  return element;
}

/** The list of backups and its Restore… button; nothing when there are none. */
function restoreRow({
  backups,
  chosen,
  busy,
  onChoose,
  onRestore,
}: {
  backups: Backup[];
  /** The backup picked before this redraw; the newest when it is gone. */
  chosen: string | undefined;
  busy: boolean;
  onChoose: (name: string) => void;
  onRestore: (backup: Backup) => void;
}): HTMLElement[] {
  const first = backups[0];
  if (!first) return [];
  const select = createPicker({
    className: 'field',
    choices: backups.map((backup) => ({
      value: backup.name,
      text: backup.encrypted
        ? `${versionTime(backup.at)} (encrypted)`
        : versionTime(backup.at),
    })),
  });
  select.value = backups.some((b) => b.name === chosen)
    ? (chosen ?? '')
    : first.name;
  onChoose(select.value);
  select.dataset.key = 'backup';
  select.setAttribute('aria-label', 'Backup to restore');
  select.addEventListener('change', () => onChoose(select.value));
  const restore = action(
    'restore',
    'Restore…',
    () => {
      const backup = backups.find((b) => b.name === select.value);
      if (backup) onRestore(backup);
    },
    busy,
  );
  return [el('div', { className: 'backup-restore' }, select, restore)];
}

/**
 * The question before a restore. Confirming restarts the host on the backup
 * and reloads every window, so this dialog only ever closes on Cancel or a
 * failure.
 */
export interface RestoreDialog {
  open(
    backup: Backup,
    where: { setAside: string | null; encryption: BackupEncryption },
  ): void;
  /** Closes it, unless a restore is on its way. */
  close(): void;
}

export function createRestoreDialog(
  api: BackupPanelApi,
  returnFocus: () => void,
): RestoreDialog {
  const title = el('h2', { className: 'dialog-title', id: 'restore-title' });
  const text = el('p');
  const error = el('p', { className: 'backup-error' });
  error.setAttribute('role', 'alert');
  // Asked for only when this computer's passphrase cannot open the backup.
  const passphrase = el('input', {
    id: 'restore-passphrase',
    type: 'password',
    className: 'field',
    autocomplete: 'off',
    spellcheck: false,
  });
  const passphraseRow = el(
    'div',
    { className: 'settings-field' },
    el('label', {
      htmlFor: passphrase.id,
      textContent: 'Passphrase of this backup',
    }),
    passphrase,
  );
  passphrase.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') restore();
  });
  const cancel = button('Cancel', () => close());
  const confirm = button('Restore', () => restore(), {
    className: 'danger confirm',
  });
  const element = modalDialog(
    title.id,
    title,
    text,
    passphraseRow,
    error,
    el('div', { className: 'dialog-actions' }, cancel, confirm),
  );
  document.body.append(element);
  let backup: Backup | undefined;
  let restoring = false;

  function setRestoring(on: boolean): void {
    restoring = on;
    confirm.textContent = on ? 'Restoring…' : 'Restore';
    // Stays focusable while busy (docs/lessons.md): presses are ignored.
    confirm.setAttribute('aria-disabled', String(on));
    cancel.disabled = on;
  }

  function open(
    next: Backup,
    {
      setAside,
      encryption,
    }: { setAside: string | null; encryption: BackupEncryption },
  ): void {
    backup = next;
    passphrase.value = '';
    passphraseRow.hidden = !next.encrypted || encryption === 'on';
    title.textContent = `Restore the backup from ${versionTime(next.at)}?`;
    text.textContent = `Ariadne replaces the whole workspace with this backup and restarts. Any shared files it holds go back into each project’s shared folder (or a new one in Documents/Ariadne when that folder’s place is not on this computer); files there now that it replaces are moved to a files folder in ${setAside ?? 'the data folder'}. The current data is kept in ${setAside ?? 'the data folder'}. Ariadne keeps the copies from the last ${KEPT_SET_ASIDE} restores and deletes older ones.`;
    error.hidden = true;
    setRestoring(false);
    element.hidden = false;
    setOthersInert(element, true);
    (passphraseRow.hidden ? cancel : passphrase).focus();
  }

  function close(): void {
    if (restoring || element.hidden) return;
    passphrase.value = '';
    element.hidden = true;
    setOthersInert(element, false);
    returnFocus();
  }

  function restore(): void {
    if (restoring || !backup) return;
    setRestoring(true);
    error.hidden = true;
    const typed = passphraseRow.hidden ? '' : passphrase.value;
    const encrypted = backup.encrypted;
    // On success every window reloads on the restored workspace.
    api
      .restoreBackup(backup.name, typed || undefined)
      .catch((reason: unknown) => {
        setRestoring(false);
        error.textContent = errorText(reason);
        error.hidden = false;
        // The passphrase this computer has may not be the one it was made with.
        if (encrypted) {
          passphraseRow.hidden = false;
          passphrase.select();
          passphrase.focus();
        } else confirm.focus();
      });
  }

  element.addEventListener('click', (event) => {
    if (event.target === element) close();
  });
  element.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });
  return { open, close };
}

/** Settings > Backups. */
export const backupsSection: SettingsSection = {
  id: 'backups',
  label: 'Backups',
  group: 'Data',
  keywords: [
    'restore',
    'backup',
    'folder',
    'encrypt',
    'passphrase',
    'shared files',
  ],
  settings: [
    {
      label: 'Backup folder',
      help: 'Where the workspace is copied once a day.',
      keywords: ['nas', 'daily', 'choose folder'],
      anchor: 'backups',
    },
    {
      label: 'Back up shared files',
      help: 'Put each project’s shared folder in the daily backup.',
      keywords: ['shared folder', 'project files', 'documents'],
      anchor: 'backup-shared-files',
    },
    {
      label: 'Encrypt backups',
      help: 'Lock backups with a passphrase.',
      keywords: ['passphrase', 'password', 'encryption'],
      anchor: 'backup-encryption',
    },
  ],
  mount(root, { api, attention, title }) {
    const holder = el('div', { id: 'backups' });
    const encryption = createBackupEncryption(api);
    const shared = createBackupSharedFiles(api);
    root.append(holder, shared.element, encryption.element);
    // The button that opened the dialog may have been redrawn meanwhile.
    const dialog = createRestoreDialog(api, () => title.focus());
    createBackupPanel({
      root: holder,
      api,
      dialog,
      onAttention: attention,
      onStatus: (status) => {
        shared.update(status);
        encryption.update(status);
      },
    });
    return {
      hide: () => {
        dialog.close();
        shared.close();
        encryption.close();
      },
    };
  },
};
