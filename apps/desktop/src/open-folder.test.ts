import type { Project } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { openLinkedFolder } from './open-folder.ts';

const project: Project = {
  id: '00000000-0000-4000-a000-000000000001',
  name: 'Game',
  icon: '',
  position: 0,
  folders: [{ path: '/work/game', missing: false }],
  createdAt: '2026-12-09T00:00:00.000Z',
  updatedAt: '2026-12-09T00:00:00.000Z',
};

function deps(over: Partial<Parameters<typeof openLinkedFolder>[1]> = {}) {
  return {
    listProjects: async () => [project],
    isDirectory: vi.fn(async () => true),
    openPath: vi.fn(async () => ''),
    ...over,
  };
}

describe('openLinkedFolder', () => {
  it('opens a folder a project links', async () => {
    const d = deps();
    await openLinkedFolder('/work/game', d);
    expect(d.openPath).toHaveBeenCalledWith('/work/game');
  });

  it('refuses any path no project links, without touching the disk', async () => {
    const d = deps();
    for (const path of ['/work/game/run.exe', '/work', '', 42, undefined]) {
      await expect(openLinkedFolder(path, d)).rejects.toThrow(
        'Not a linked folder',
      );
    }
    expect(d.isDirectory).not.toHaveBeenCalled();
    expect(d.openPath).not.toHaveBeenCalled();
  });

  it('refuses a linked path that is now a file or gone', async () => {
    for (const isDirectory of [
      async () => false,
      async () => {
        throw new Error('ENOENT');
      },
    ]) {
      const d = deps({ isDirectory });
      await expect(openLinkedFolder('/work/game', d)).rejects.toThrow(
        'not on this computer',
      );
      expect(d.openPath).not.toHaveBeenCalled();
    }
  });

  it('gives up on a folder that does not answer', async () => {
    const d = deps({
      isDirectory: () => new Promise<boolean>(() => undefined),
      timeoutMs: 10,
    });
    await expect(openLinkedFolder('/work/game', d)).rejects.toThrow(
      'did not answer',
    );
    expect(d.openPath).not.toHaveBeenCalled();
  });

  it('reports what the file manager said when it fails', async () => {
    const d = deps({ openPath: async () => 'No application' });
    await expect(openLinkedFolder('/work/game', d)).rejects.toThrow(
      'No application',
    );
  });
});
