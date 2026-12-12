// @vitest-environment happy-dom
import type { BackupStatus } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  createBackupSharedFiles,
  restoredText,
  sharedFilesText,
} from './backup-shared-files.ts';

const AT = new Date(2026, 11, 12, 7, 0).toISOString();

function status(sharedFiles: Partial<BackupStatus['sharedFiles']>) {
  return {
    sharedFiles: { on: true, last: null, restored: null, ...sharedFiles },
  } as BackupStatus;
}

const last = {
  at: AT,
  folders: 2,
  files: 24,
  bytes: 12 * 1024 ** 2,
  missing: [],
  unread: 0,
};

describe('sharedFilesText', () => {
  it('says nothing before the first backup, and when switched off', () => {
    expect(sharedFilesText(status({}))).toEqual([]);
    expect(sharedFilesText(status({ on: false, last }))).toEqual([
      'New backups leave shared files out; backups already made keep theirs.',
    ]);
  });

  it('says what the last backup holds and what it left out', () => {
    expect(sharedFilesText(status({ last }))).toEqual([
      'The last backup holds the workspace and 2 shared folders: 24 files, 12 MB.',
    ]);
    expect(
      sharedFilesText(
        status({
          last: {
            ...last,
            folders: 1,
            files: 1,
            missing: ['Game', 'Book', 'Notes', 'Site'],
            unread: 1,
          },
        }),
      ),
    ).toEqual([
      'The last backup holds the workspace and 1 shared folder: 1 file, 12 MB.',
      'Not found, so not in it: the shared folders of Game, Book, Notes and 1 more.',
      '1 file could not be read (open in another app, not allowed, or past 100,000 files) and is not in it.',
    ]);
    expect(
      sharedFilesText(
        status({ last: { ...last, folders: 0, files: 0, missing: ['Game'] } }),
      ),
    ).toEqual([
      'The last backup holds the workspace. No project’s shared folder was there to add.',
      'Not found, so not in it: the shared folder of Game.',
    ]);
  });
});

describe('restoredText', () => {
  const now = new Date(2026, 11, 12, 9, 0);
  it('says what the last restore put back', () => {
    expect(restoredText(status({}), now)).toBe('');
    expect(
      restoredText(
        status({
          restored: { at: AT, files: 3, failed: 1, keptIn: '/data/files-x' },
        }),
        now,
      ),
    ).toMatch(
      /^Last restore \(Today .+\): put back 3 shared files\. 1 file could not be written\. The files it replaced are kept with the copies from before a restore\.$/,
    );
  });
});

describe('the Shared files switch', () => {
  const full = (sharedFiles: Partial<BackupStatus['sharedFiles']>) => ({
    ...status(sharedFiles),
    folder: '/nas',
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve));

  function setup(answer: () => Promise<BackupStatus>) {
    const call = vi.fn(answer);
    const part = createBackupSharedFiles({ call } as never);
    document.body.replaceChildren(part.element);
    const box = part.element.querySelector('input')!;
    return { part, call, box };
  }

  it('waits for a folder, then switches off and on, keeping focus', async () => {
    const { part, call, box } = setup(() =>
      Promise.resolve(full({ on: false })),
    );
    expect(part.element.hidden).toBe(true);
    expect(box.disabled).toBe(true);
    part.update(full({ last }));
    expect(part.element.hidden).toBe(false);
    expect(box.checked).toBe(true);
    box.focus();
    box.click();
    // An older status from the panel does not flip it back meanwhile.
    part.update(full({ last }));
    expect(box.checked).toBe(false);
    await settle();
    expect(call).toHaveBeenCalledWith('backups.setSharedFiles', { on: false });
    expect(box.checked).toBe(false);
    expect(document.activeElement).toBe(box);
    expect(part.element.textContent).toContain(
      'New backups leave shared files out; backups already made keep theirs.',
    );
  });

  it('says why a switch failed and shows the setting as it is', async () => {
    const { part, box } = setup(() => Promise.reject(new Error('Host gone')));
    part.update(full({}));
    box.click();
    await settle();
    expect(box.checked).toBe(true);
    expect(part.element.querySelector('[role="alert"]')?.textContent).toBe(
      'Host gone',
    );
  });
});
