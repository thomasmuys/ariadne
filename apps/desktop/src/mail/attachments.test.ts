import { FILE_PART_BYTES } from '@ariadne/contracts';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  openAttachment,
  saveAttachment,
  type AttachmentDeps,
} from './attachments.ts';

const FOLDER = join('tmp', 'Opened files', 'Mail');

function computer(name: string, bytes: Uint8Array, saveTo?: string) {
  const written = new Map<string, Uint8Array[]>();
  const deps = {
    read: vi.fn(async (_ref, offset: number, length: number) => ({
      name,
      size: bytes.length,
      data: bytes.slice(offset, offset + length),
    })),
    folder: FOLDER,
    write: vi.fn(async (path: string, parts: Uint8Array[]) => {
      written.set(path, parts);
    }),
    openPath: vi.fn(async () => ''),
    showItemInFolder: vi.fn(),
    choosePath: vi.fn(async () => saveTo),
  } satisfies AttachmentDeps;
  return { deps, written };
}

describe('openAttachment', () => {
  it('reads it in parts, writes a copy under its name and opens it', async () => {
    const bytes = new Uint8Array(FILE_PART_BYTES + 3).fill(7);
    const { deps, written } = computer('Report.pdf', bytes);
    await openAttachment({ id: 4, index: 1, name: 'ignored' }, deps);
    expect(deps.read).toHaveBeenCalledWith(
      { id: 4, index: 1 },
      FILE_PART_BYTES,
      FILE_PART_BYTES,
    );
    const [path, parts] = [...written][0]!;
    // The host's name, not the window's, in a folder of its own.
    expect(path.startsWith(FOLDER)).toBe(true);
    expect(path.endsWith(join('', 'Report.pdf'))).toBe(true);
    expect(parts.map((part) => part.length)).toEqual([FILE_PART_BYTES, 3]);
    expect(deps.openPath).toHaveBeenCalledWith(path);
  });

  it('only shows a program in its folder, under a name that is safe on disk', async () => {
    const { deps, written } = computer('..\\setup.exe', new Uint8Array(2));
    await openAttachment({ id: 4, index: 0, name: 'x' }, deps);
    const [path] = [...written][0]!;
    expect(path.endsWith('.._setup.exe')).toBe(true);
    expect(deps.openPath).not.toHaveBeenCalled();
    expect(deps.showItemInFolder).toHaveBeenCalledWith(path);
  });

  it('refuses a request that names no attachment', async () => {
    const { deps } = computer('a.pdf', new Uint8Array(2));
    await expect(
      openAttachment({ id: 4, index: -1, name: 'a.pdf' }, deps),
    ).rejects.toThrow();
    expect(deps.read).not.toHaveBeenCalled();
  });
});

describe('saveAttachment', () => {
  it('asks where first, offering its name, then saves it there', async () => {
    const saveTo = join('home', 'Downloads', 'Report.pdf');
    const { deps, written } = computer('Report.pdf', new Uint8Array(5), saveTo);
    expect(
      await saveAttachment({ id: 4, index: 0, name: 'Report: Q4.pdf' }, deps),
    ).toBe(true);
    expect(deps.choosePath).toHaveBeenCalledWith('Report_ Q4.pdf');
    expect(written.get(saveTo)?.[0]?.length).toBe(5);
    expect(deps.openPath).not.toHaveBeenCalled();
  });

  it('fetches nothing when the user cancels', async () => {
    const { deps } = computer('a.pdf', new Uint8Array(5));
    expect(await saveAttachment({ id: 4, index: 0, name: 'a.pdf' }, deps)).toBe(
      false,
    );
    expect(deps.read).not.toHaveBeenCalled();
    expect(deps.write).not.toHaveBeenCalled();
  });
});
