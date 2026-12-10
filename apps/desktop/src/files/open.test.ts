import { FILE_PART_BYTES } from '@ariadne/contracts';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  isRunnable,
  openStoredFile,
  safeFileName,
  type OpenFileDeps,
} from './open.ts';

const ID = '0b7c3a2e-8f6d-4c1a-9e5b-2d4f6a8c0e1f';
const FOLDER = join('tmp', 'Ariadne files');

function computer(bytes: Uint8Array, existing?: number) {
  const written = new Map<string, Uint8Array[]>();
  const deps = {
    files: {
      info: async () => ({
        type: 'application/octet-stream' as const,
        size: bytes.length,
      }),
      read: vi.fn(async (_id: string, offset: number, length: number) => ({
        type: 'application/octet-stream' as const,
        size: bytes.length,
        data: bytes.slice(offset, offset + length),
      })),
    },
    folder: FOLDER,
    sizeOf: async () => existing,
    write: vi.fn(async (path: string, parts: Uint8Array[]) => {
      written.set(path, parts);
    }),
    openPath: vi.fn(async () => ''),
    showItemInFolder: vi.fn(),
  } satisfies OpenFileDeps;
  return { deps, written };
}

describe('openStoredFile', () => {
  it('writes a copy under its name and opens it', async () => {
    const bytes = new Uint8Array(FILE_PART_BYTES + 5).fill(1);
    const { deps, written } = computer(bytes);
    await openStoredFile({ id: ID, name: 'Plan.docx' }, deps);
    const path = join(FOLDER, ID, 'Plan.docx');
    const parts = written.get(path)!;
    expect(parts.map((part) => part.length)).toEqual([FILE_PART_BYTES, 5]);
    expect(deps.openPath).toHaveBeenCalledWith(path);
    expect(deps.showItemInFolder).not.toHaveBeenCalled();
  });

  it('reuses a copy already written', async () => {
    const { deps } = computer(new Uint8Array(3), 3);
    await openStoredFile({ id: ID, name: 'a.zip' }, deps);
    expect(deps.write).not.toHaveBeenCalled();
    expect(deps.openPath).toHaveBeenCalled();
  });

  it('only shows programs and scripts in their folder', async () => {
    const { deps } = computer(new Uint8Array(3));
    await openStoredFile({ id: ID, name: 'setup.EXE' }, deps);
    await openStoredFile({ id: ID, name: 'run.sh' }, deps);
    expect(deps.openPath).not.toHaveBeenCalled();
    expect(deps.showItemInFolder).toHaveBeenCalledWith(
      join(FOLDER, ID, 'setup.EXE'),
    );
  });

  it('keeps names inside its own folder', async () => {
    const { deps, written } = computer(new Uint8Array(3));
    await openStoredFile({ id: ID, name: '../../evil.txt' }, deps);
    expect([...written.keys()]).toEqual([join(FOLDER, ID, '_.._evil.txt')]);
  });

  it('refuses anything but a stored file, and says when opening fails', async () => {
    const { deps } = computer(new Uint8Array(3));
    await expect(
      openStoredFile({ id: '../x', name: 'a' }, deps),
    ).rejects.toThrow(/Not a stored file/);
    await expect(openStoredFile('a.pdf', deps)).rejects.toThrow();
    deps.openPath.mockResolvedValueOnce('No app for this file');
    await expect(
      openStoredFile({ id: ID, name: 'a.xyz' }, deps),
    ).rejects.toThrow('Could not open a.xyz: No app for this file');
  });

  it('stops when the host answers with nothing', async () => {
    const { deps } = computer(new Uint8Array(3));
    deps.files.read.mockImplementation(async () => ({
      type: 'application/octet-stream' as const,
      size: 3,
      data: new Uint8Array(),
    }));
    await expect(
      openStoredFile({ id: ID, name: 'a.txt' }, deps),
    ).rejects.toThrow(/ended early/);
  });
});

describe('safeFileName', () => {
  it('removes folders and characters systems refuse', () => {
    expect(safeFileName('a/b\\c:d*?"<>|.pdf')).toBe('a_b_c_d______.pdf');
    expect(safeFileName('notes. ')).toBe('notes');
    expect(safeFileName('CON.txt')).toBe('_CON.txt');
    expect(safeFileName('...')).toBe('file');
    expect(safeFileName('.bashrc')).toBe('bashrc');
    expect(safeFileName('line\nbreak.txt')).toBe('line_break.txt');
  });

  it('shortens long names but keeps the extension', () => {
    const name = safeFileName(`${'x'.repeat(300)}.pdf`);
    expect(name).toHaveLength(120);
    expect(name.endsWith('.pdf')).toBe(true);
  });
});

describe('isRunnable', () => {
  it('knows programs and scripts by their extension', () => {
    expect(isRunnable('x.exe')).toBe(true);
    expect(isRunnable('x.Command')).toBe(true);
    expect(isRunnable('manual.chm')).toBe(true);
    expect(isRunnable('disk.iso')).toBe(true);
    expect(isRunnable('site.webloc')).toBe(true);
    expect(isRunnable('x.pdf')).toBe(false);
    expect(isRunnable('exe')).toBe(false);
  });
});
