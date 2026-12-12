import { describe, expect, it } from 'vitest';
import { trashSharedFiles, type TrashSharedDeps } from './trash.ts';

const TOKEN = '6a0f3a52-3f0e-4b6f-9b0e-2b8a1f9c1d10';

function deps(paths: string[], refuse: string[] = []) {
  const trashed: string[] = [];
  const failed: string[][] = [];
  const asked: string[] = [];
  const made: TrashSharedDeps = {
    take: async (token) => {
      asked.push(token);
      return paths;
    },
    trashItem: async (path) => {
      if (refuse.includes(path)) throw new Error('no trash here');
      trashed.push(path);
    },
    failed: async (refused) => {
      failed.push(refused);
    },
  };
  return { made, trashed, failed, asked };
}

describe('moving deleted shared files to the trash', () => {
  it('moves only the paths the host hid for the token', async () => {
    const { made, trashed, asked } = deps(['/s/a.md', '/s/shots']);
    await trashSharedFiles(TOKEN, made);
    expect(asked).toEqual([TOKEN]);
    expect(trashed).toEqual(['/s/a.md', '/s/shots']);
  });

  it('refuses anything but a token', async () => {
    const { made, asked } = deps(['/etc/passwd']);
    await expect(trashSharedFiles('/etc/passwd', made)).rejects.toThrow(
      'Not a delete of shared files',
    );
    expect(asked).toEqual([]);
  });

  it('shows again what the trash refused, and says so', async () => {
    const { made, trashed, failed } = deps(['/s/a.md', '/s/b.md'], ['/s/b.md']);
    await expect(trashSharedFiles(TOKEN, made)).rejects.toThrow(
      'The system trash refused b.md, so it stays in the shared folder.',
    );
    expect(trashed).toEqual(['/s/a.md']);
    expect(failed).toEqual([['/s/b.md']]);
  });
});
