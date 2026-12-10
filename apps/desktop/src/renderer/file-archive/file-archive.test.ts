// @vitest-environment happy-dom
import { fileUrl, type ArchivedFile } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { archivedChoice, archivedMeta } from './archived-files.ts';
import { createFileArchive } from './file-archive.ts';

afterEach(() => document.body.replaceChildren());

const PNG: ArchivedFile = {
  id: '3f0c5a52-8d0e-4c41-9d55-2b1b0c7d9e10',
  type: 'image/png',
  size: 245_760,
  addedAt: '2026-12-03T09:00:00.000Z',
};
const PDF: ArchivedFile = {
  id: '00000000-0000-4000-8000-000000000002',
  type: 'application/pdf',
  size: 2_516_582,
  addedAt: '2026-11-20T09:00:00.000Z',
};

/** A stand-in host that keeps `files` as the archive. */
function setUp(start: ArchivedFile[] = [PNG, PDF]) {
  let files = start;
  const call = vi.fn(async (method: string, params?: unknown) => {
    if (method === 'files.archive') return files;
    const { ids } = params as { ids: string[] };
    files = files.filter((file) => !ids.includes(file.id));
    return { deleted: ids, compacted: true };
  });
  const openFile = vi.fn();
  const archive = createFileArchive({
    api: { call } as unknown as Parameters<typeof createFileArchive>[0]['api'],
    openFile,
  });
  const opener = document.createElement('button');
  document.body.append(opener, archive.element);
  opener.focus();
  const rows = () =>
    [...archive.element.querySelectorAll('.file-archive-row')].map(
      (row) => row.querySelector('.file-archive-name')?.textContent,
    );
  const buttons = (text: string) =>
    [...archive.element.querySelectorAll('button')].filter(
      (b) => b.textContent === text,
    );
  return { archive, call, openFile, opener, rows, buttons };
}

describe('archived files', () => {
  it('says what a file is, how big and when it was added', () => {
    expect(archivedMeta(PNG, new Date('2026-12-10T12:00:00Z'))).toMatch(
      /^240 KB · Added /,
    );
    expect(archivedChoice(PDF)).toEqual({
      src: fileUrl(PDF.id),
      type: 'application/pdf',
      size: 2_516_582,
      name: 'Archived file.pdf',
    });
  });
});

describe('File archive', () => {
  it('lists the files, opens one, and gives focus back on close', async () => {
    const { archive, openFile, opener, rows, buttons } = setUp();
    archive.browse();
    expect(archive.element.hidden).toBe(false);
    await vi.waitFor(() => expect(rows()).toEqual(['PNG image', 'PDF']));
    const preview = archive.element.querySelector('img');
    expect(preview?.getAttribute('src')).toBe(fileUrl(PNG.id));
    buttons('Open')[1]!.click();
    expect(openFile).toHaveBeenCalledWith({
      id: PDF.id,
      name: 'Archived file.pdf',
    });
    buttons('Close')[0]!.click();
    expect(archive.element.hidden).toBe(true);
    expect(document.activeElement).toBe(opener);
  });

  it('deletes a file for good on the second press only', async () => {
    const { archive, call, rows, buttons } = setUp();
    archive.browse();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    const forever = buttons('Delete forever')[0]!;
    forever.click();
    expect(call).not.toHaveBeenCalledWith('files.deleteForever', {
      ids: [PNG.id],
    });
    forever.click();
    await vi.waitFor(() => expect(rows()).toEqual(['PDF']));
    expect(call).toHaveBeenCalledWith('files.deleteForever', {
      ids: [PNG.id],
    });
    expect(archive.element.textContent).toContain('Deleted the file for good.');
  });

  it('shows what went wrong when a delete is refused', async () => {
    const { archive, call, rows, buttons } = setUp();
    call.mockImplementation(async (method: string) => {
      if (method === 'files.archive') return [PNG, PDF];
      throw new Error(
        'bad_request: A backup is running. Delete the files once it has finished.',
      );
    });
    archive.browse();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    const forever = buttons('Delete forever')[0]!;
    forever.click();
    forever.click();
    await vi.waitFor(() =>
      expect(
        archive.element.querySelector('.file-archive-problem')?.textContent,
      ).toBe('A backup is running. Delete the files once it has finished.'),
    );
    expect(rows()).toHaveLength(2);
  });

  it('picks a file to put back, or nothing when cancelled', async () => {
    const { archive, rows } = setUp();
    const picked = archive.pick();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    expect(archive.element.querySelector('.file-archive-pick')).not.toBeNull();
    archive.element
      .querySelector<HTMLButtonElement>('.file-archive-pick')!
      .click();
    expect(await picked).toEqual(archivedChoice(PNG));
    expect(archive.element.hidden).toBe(true);

    const cancelled = archive.pick();
    archive.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(await cancelled).toBeUndefined();
  });

  it('says so when the archive is empty', async () => {
    const { archive, buttons } = setUp([]);
    archive.browse();
    await vi.waitFor(() =>
      expect(archive.element.textContent).toContain('Nothing in the archive.'),
    );
    expect(buttons('Delete all forever')[0]?.hidden).toBe(true);
  });
});
