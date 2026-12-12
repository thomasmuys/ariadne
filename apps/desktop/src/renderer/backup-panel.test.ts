// @vitest-environment happy-dom
import type { BackupStatus, HostEvent } from '@ariadne/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Picker } from './picker/picker.ts';
import type { HostConnectionState } from '../host-client.ts';
import {
  backupAttention,
  createBackupPanel,
  createRestoreDialog,
  lastBackupText,
  setAsideText,
} from './backup-panel.ts';

const FOLDER = '/Volumes/nas/ariadne';

function status(overrides: Partial<BackupStatus> = {}): BackupStatus {
  return {
    folder: FOLDER,
    backups: [
      {
        name: 'ariadne-2026-12-10.sqlite',
        day: '2026-12-10',
        at: new Date(2026, 11, 10, 7, 12).toISOString(),
        bytes: 2048,
        encrypted: false,
      },
      {
        name: 'ariadne-2026-12-09.sqlite',
        day: '2026-12-09',
        at: new Date(2026, 11, 9, 7, 10).toISOString(),
        bytes: 2000,
        encrypted: false,
      },
    ],
    running: false,
    problem: null,
    setAsideFolder: '/home/thomas/.ariadne/before-restore',
    setAside: { count: 0, bytes: 0 },
    encryption: 'off',
    sharedFiles: { on: true, last: null, restored: null },
    ...overrides,
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve));

const CONNECTED = {
  status: 'connected',
  health: {
    status: 'ok',
    protocolVersion: 1,
    hostVersion: '0.0.0',
    startedAt: '2026-12-10T08:00:00.000Z',
  },
} satisfies HostConnectionState;

function setup(
  first: BackupStatus,
  hostState: HostConnectionState = CONNECTED,
) {
  document.body.innerHTML =
    '<button id="open-settings">Settings</button><div id="backups"></div>';
  const root = document.querySelector<HTMLElement>('#backups')!;
  const settingsButton = document.querySelector<HTMLElement>('#open-settings')!;
  let hostEvent: (event: HostEvent) => void = () => undefined;
  let hostStateListener: (state: HostConnectionState) => void = () => undefined;
  let current = first;
  const calls: { method: string; params: unknown }[] = [];
  const api = {
    call: vi.fn((method: string, params?: unknown) => {
      calls.push({ method, params });
      return Promise.resolve(current);
    }),
    onHostEvent: (listener: (event: HostEvent) => void) => {
      hostEvent = listener;
      return () => undefined;
    },
    getHostState: vi.fn(() => Promise.resolve(hostState)),
    onHostState: (listener: (state: HostConnectionState) => void) => {
      hostStateListener = listener;
      return () => undefined;
    },
    pickBackupFolder: vi.fn(() => Promise.resolve<string | null>(FOLDER)),
    restoreBackup: vi.fn(() => Promise.resolve()),
    openSetAsideFolder: vi.fn(() => Promise.resolve()),
  };
  const attention: (string | undefined)[] = [];
  createBackupPanel({
    root,
    api: api as never,
    dialog: createRestoreDialog(api as never, () => settingsButton.focus()),
    onAttention: (reason) => attention.push(reason),
  });
  const buttonNamed = (name: string) =>
    [...document.querySelectorAll('button')].find(
      (b) => b.textContent === name,
    );
  return {
    root,
    api,
    calls,
    attention,
    buttonNamed,
    setStatus: (next: BackupStatus) => (current = next),
    fire: (event: HostEvent) => hostEvent(event),
    setHostState: (state: HostConnectionState) => hostStateListener(state),
  };
}

beforeEach(() => {
  vi.useRealTimers();
});

describe('lastBackupText', () => {
  const now = new Date(2026, 11, 10, 9, 0);
  it('says when the newest backup ran, or that one runs now', () => {
    expect(lastBackupText(status(), now)).toMatch(/^Last backup: Today /);
    expect(lastBackupText(status({ running: true }), now)).toBe('Backing up…');
    expect(lastBackupText(status({ backups: [] }), now)).toBe('No backup yet.');
  });

  it('flags Settings only when a backup failed', () => {
    expect(backupAttention(status())).toBeUndefined();
    expect(backupAttention(status({ problem: 'The last backup failed' }))).toBe(
      'A backup failed.',
    );
    expect(backupAttention(status({ encryption: 'locked' }))).toBe(
      'Backups need the passphrase.',
    );
  });
});

describe('setAsideText', () => {
  it('counts the copies from before a restore and their size', () => {
    expect(setAsideText(status())).toBe('');
    expect(
      setAsideText(status({ setAside: { count: 1, bytes: 5 * 1024 ** 2 } })),
    ).toBe(
      '1 copy from before a restore, 5.0 MB. Ariadne keeps the copies from the last 3 restores.',
    );
    expect(
      setAsideText(status({ setAside: { count: 3, bytes: 2.5 * 1024 ** 3 } })),
    ).toBe(
      '3 copies from before a restore, 2.5 GB. Ariadne keeps the copies from the last 3 restores.',
    );
  });
});

describe('backup panel', () => {
  it('shows the copies from before a restore and opens their folder', async () => {
    const panel = setup(status());
    await settle();
    expect(panel.buttonNamed('Show copies')).toBeUndefined();

    panel.setStatus(status({ setAside: { count: 2, bytes: 3 * 1024 ** 2 } }));
    panel.fire({ type: 'event', event: 'backups.changed', data: {} });
    await settle();
    expect(panel.root.textContent).toContain(
      '2 copies from before a restore, 3.0 MB.',
    );
    panel.buttonNamed('Show copies')?.click();
    await settle();
    expect(panel.api.openSetAsideFolder).toHaveBeenCalledTimes(1);

    panel.api.openSetAsideFolder.mockRejectedValueOnce(
      new Error('Could not open the folder'),
    );
    panel.buttonNamed('Show copies')?.click();
    await settle();
    expect(panel.root.textContent).toContain('Could not open the folder');
  });

  it('offers to choose a folder, then shows it with the backups', async () => {
    const panel = setup(status({ folder: null, backups: [] }));
    await settle();
    expect(panel.root.textContent).toContain('once a day');

    panel.setStatus(status());
    panel.buttonNamed('Choose folder…')?.click();
    await settle();
    expect(panel.api.pickBackupFolder).toHaveBeenCalled();
    expect(panel.calls.at(-1)).toEqual({
      method: 'backups.setFolder',
      params: { folder: FOLDER },
    });
    expect(panel.root.textContent).toContain(FOLDER);
    expect(panel.root.textContent).toContain('Last backup: ');
    const select = panel.root.querySelector<Picker>('.picker')!;
    expect(select.choices).toHaveLength(2);
    expect(select.value).toBe('ariadne-2026-12-10.sqlite');
  });

  it('does nothing when the folder dialog is cancelled', async () => {
    const panel = setup(status({ folder: null, backups: [] }));
    await settle();
    panel.api.pickBackupFolder.mockResolvedValueOnce(null);
    panel.buttonNamed('Choose folder…')?.click();
    await settle();
    expect(panel.calls.map((c) => c.method)).toEqual(['backups.status']);
  });

  it('shows a failed backup and flags Settings', async () => {
    const panel = setup(status());
    await settle();
    panel.setStatus(status({ problem: 'The last backup failed: offline.' }));
    panel.fire({ type: 'event', event: 'backups.changed', data: {} });
    await settle();
    expect(panel.root.textContent).toContain('The last backup failed');
    expect(panel.attention.at(-1)).toBe('A backup failed.');
  });

  it('keeps the newest status when an older answer lands last', async () => {
    const panel = setup(status());
    await settle();
    let answerOld!: (value: BackupStatus) => void;
    panel.api.call.mockImplementationOnce(
      () => new Promise((resolve) => (answerOld = resolve)),
    );
    panel.fire({ type: 'event', event: 'backups.changed', data: {} });
    panel.setStatus(status({ running: true }));
    panel.fire({ type: 'event', event: 'backups.changed', data: {} });
    await settle();
    answerOld(status({ backups: [] }));
    await settle();
    expect(panel.root.textContent).toContain('Backing up…');
  });

  it('leaves the backup list alone while it has focus', async () => {
    const panel = setup(status());
    await settle();
    const select = panel.root.querySelector<Picker>('.picker')!;
    select.focus();
    panel.setStatus(status({ running: true }));
    panel.fire({ type: 'event', event: 'backups.changed', data: {} });
    await settle();
    expect(panel.root.querySelector<Picker>('.picker')).toBe(select);
    select.blur();
    await settle();
    expect(panel.root.textContent).toContain('Backing up…');
  });

  it('waits for the host connection before asking for the status', async () => {
    const panel = setup(status(), { status: 'connecting' });
    await settle();
    expect(panel.calls).toEqual([]);
    expect(panel.root.querySelector<HTMLElement>('.backup-error')?.hidden).toBe(
      true,
    );

    panel.setHostState(CONNECTED);
    await settle();
    expect(panel.calls.map((c) => c.method)).toEqual(['backups.status']);
    expect(panel.root.textContent).toContain(FOLDER);
  });

  it('clears a failed first call once the connection is up', async () => {
    const panel = setup(status({ folder: null, backups: [] }));
    panel.api.call.mockRejectedValueOnce(
      new Error('Not connected to the host'),
    );
    await settle();
    expect(panel.root.textContent).toContain('Not connected to the host');

    panel.setHostState(CONNECTED);
    await settle();
    expect(panel.root.textContent).not.toContain('Not connected');
    expect(panel.root.textContent).toContain('once a day');
  });

  it('asks again after a reconnect', async () => {
    const panel = setup(status({ backups: [] }));
    await settle();
    expect(panel.root.textContent).toContain('No backup yet.');

    panel.setHostState({
      status: 'reconnecting',
      attempt: 1,
      retryInMs: 500,
    });
    panel.setStatus(status());
    panel.setHostState(CONNECTED);
    await settle();
    expect(panel.calls.map((c) => c.method)).toEqual([
      'backups.status',
      'backups.status',
    ]);
    expect(panel.root.textContent).toContain('Last backup: ');
  });

  it('keeps a failed action in view when the status loads again', async () => {
    const panel = setup(status());
    await settle();
    panel.api.call.mockRejectedValueOnce(new Error('The folder is offline.'));
    panel.buttonNamed('Back up now')?.click();
    await settle();
    panel.fire({ type: 'event', event: 'backups.changed', data: {} });
    await settle();
    expect(panel.root.textContent).toContain('The folder is offline.');
  });

  it('restores the chosen backup after a confirmation', async () => {
    const panel = setup(status());
    await settle();
    const select = panel.root.querySelector<Picker>('.picker')!;
    select.value = 'ariadne-2026-12-09.sqlite';
    select.dispatchEvent(new Event('change'));
    panel.buttonNamed('Restore…')?.click();

    const dialog = document.querySelector<HTMLElement>('.dialog-backdrop')!;
    expect(dialog.hidden).toBe(false);
    expect(dialog.textContent).toContain(
      '/home/thomas/.ariadne/before-restore',
    );
    expect(panel.root.inert).toBe(true);

    panel.api.restoreBackup.mockRejectedValueOnce(
      new Error('bad_request: Agents are working in the workspace.'),
    );
    panel.buttonNamed('Restore')?.click();
    await settle();
    expect(panel.api.restoreBackup).toHaveBeenCalledWith(
      'ariadne-2026-12-09.sqlite',
      undefined,
    );
    expect(dialog.textContent).toContain('Agents are working');

    panel.buttonNamed('Cancel')?.click();
    expect(dialog.hidden).toBe(true);
    expect(panel.root.inert).toBe(false);
    expect(document.activeElement?.id).toBe('open-settings');
  });

  it('asks for the passphrase of an encrypted backup this computer cannot open', async () => {
    const encrypted = status({
      encryption: 'locked',
      backups: [
        {
          name: 'ariadne-2026-12-10.sqlite.enc',
          day: '2026-12-10',
          at: new Date(2026, 11, 10, 7, 12).toISOString(),
          bytes: 2048,
          encrypted: true,
        },
      ],
    });
    const panel = setup(encrypted);
    await settle();
    const select = panel.root.querySelector<Picker>('.picker')!;
    expect(select.choices[0]?.text).toContain('(encrypted)');
    panel.buttonNamed('Restore…')?.click();

    const field = document.querySelector<HTMLInputElement>(
      '#restore-passphrase',
    )!;
    expect(field.closest<HTMLElement>('.settings-field')?.hidden).toBe(false);
    expect(document.activeElement).toBe(field);
    field.value = 'correct horse';
    panel.buttonNamed('Restore')?.click();
    await settle();
    expect(panel.api.restoreBackup).toHaveBeenCalledWith(
      'ariadne-2026-12-10.sqlite.enc',
      'correct horse',
    );
  });

  it('asks for the passphrase once the one on this computer fails', async () => {
    const encrypted = status({
      encryption: 'on',
      backups: [
        {
          name: 'ariadne-2026-12-10.sqlite.enc',
          day: '2026-12-10',
          at: new Date(2026, 11, 10, 7, 12).toISOString(),
          bytes: 2048,
          encrypted: true,
        },
      ],
    });
    const panel = setup(encrypted);
    await settle();
    panel.buttonNamed('Restore…')?.click();
    const row = document
      .querySelector('#restore-passphrase')!
      .closest<HTMLElement>('.settings-field')!;
    expect(row.hidden).toBe(true);

    panel.api.restoreBackup.mockRejectedValueOnce(
      new Error(
        'bad_request: The passphrase on this computer does not open this backup.',
      ),
    );
    panel.buttonNamed('Restore')?.click();
    await settle();
    expect(panel.api.restoreBackup).toHaveBeenCalledWith(
      'ariadne-2026-12-10.sqlite.enc',
      undefined,
    );
    expect(row.hidden).toBe(false);
    expect(document.activeElement?.id).toBe('restore-passphrase');
  });
});
