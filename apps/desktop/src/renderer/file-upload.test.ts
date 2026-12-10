import { FILE_PART_BYTES, MAX_UPLOAD_BYTES } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import type { AriadneBridge } from '../ipc.ts';
import { uploadFile } from './file-upload.ts';

const ID = '0b7c3a2e-8f6d-4c1a-9e5b-2d4f6a8c0e1f';
const UPLOAD = '9f1c2b3a-4d5e-4f60-8a7b-6c5d4e3f2a10';

/** A host stand-in that keeps what it is sent. */
function fakeHost() {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const api = {
    call: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (method === 'files.begin') return { upload: UPLOAD };
      if (method === 'files.finish') {
        return { id: ID, type: 'application/pdf', size: 7 };
      }
      return null;
    },
  } as unknown as Pick<AriadneBridge, 'call'>;
  return { api, calls };
}

describe('uploadFile', () => {
  it('sends a file in parts, in order, and says what the host stored', async () => {
    const { api, calls } = fakeHost();
    const size = FILE_PART_BYTES + 3;
    const file = new Blob([new Uint8Array(size).fill(65)]);
    expect(await uploadFile(api, file)).toEqual({
      src: `ariadne-file://files/${ID}`,
      type: 'application/pdf',
      size: 7,
    });
    expect(calls.map((call) => call.method)).toEqual([
      'files.begin',
      'files.append',
      'files.append',
      'files.finish',
    ]);
    expect(calls[0]!.params).toEqual({ size });
    expect(calls[1]!.params).toMatchObject({ upload: UPLOAD, offset: 0 });
    expect(calls[2]!.params).toEqual({
      upload: UPLOAD,
      offset: FILE_PART_BYTES,
      data: 'QUFB',
    });
  });

  it('cancels the upload when a part cannot be read', async () => {
    const { api, calls } = fakeHost();
    const broken = {
      size: 10,
      slice: () => ({
        arrayBuffer: () => Promise.reject(new Error('File was moved')),
      }),
    } as unknown as Blob;
    await expect(uploadFile(api, broken)).rejects.toThrow('File was moved');
    expect(calls.map((call) => call.method)).toEqual([
      'files.begin',
      'files.cancel',
    ]);
    expect(calls[1]!.params).toEqual({ upload: UPLOAD });
  });

  it('refuses empty files and files over the cap before sending anything', async () => {
    const { api, calls } = fakeHost();
    await expect(uploadFile(api, new Blob([]))).rejects.toThrow(/empty/);
    const big = { size: 40 * 1024 * 1024 } as Blob;
    const justOver = { size: MAX_UPLOAD_BYTES + 1 } as Blob;
    await expect(uploadFile(api, big)).rejects.toThrow(
      'Files up to 25 MB fit in a page, and this one is 40 MB.',
    );
    await expect(uploadFile(api, justOver)).rejects.toThrow(/up to 25 MB/);
    expect(calls).toEqual([]);
  });
});
