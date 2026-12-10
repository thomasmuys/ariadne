import { describe, expect, it, vi } from 'vitest';
import { openProjectFile, type OpenProjectFileDeps } from './open.ts';

function computer(
  where: (path: string) => Promise<string>,
  executable = false,
) {
  return {
    locate: vi.fn(async (path: string) => ({
      path: await where(path),
      executable,
    })),
    openPath: vi.fn(async () => ''),
    showItemInFolder: vi.fn(),
  } satisfies OpenProjectFileDeps;
}

describe('openProjectFile', () => {
  it('opens the file where the host found it', async () => {
    const deps = computer(async () => '/real/game/notes.md');
    await openProjectFile({ path: '/game/notes.md', show: false }, deps);
    expect(deps.locate).toHaveBeenCalledWith('/game/notes.md');
    expect(deps.openPath).toHaveBeenCalledWith('/real/game/notes.md');
    expect(deps.showItemInFolder).not.toHaveBeenCalled();
  });

  it('shows it in its folder when asked, and a program always', async () => {
    const deps = computer(async (path) => path);
    await openProjectFile({ path: '/game/notes.md', show: true }, deps);
    await openProjectFile({ path: '/game/setup.EXE', show: false }, deps);
    await openProjectFile({ path: '/game/run.sh', show: false }, deps);
    expect(deps.showItemInFolder.mock.calls).toEqual([
      ['/game/notes.md'],
      ['/game/setup.EXE'],
      ['/game/run.sh'],
    ]);
    expect(deps.openPath).not.toHaveBeenCalled();
  });

  it('only shows a file with an execute bit, whatever its name', async () => {
    const deps = computer(async (path) => path, true);
    await openProjectFile({ path: '/game/build', show: false }, deps);
    expect(deps.showItemInFolder).toHaveBeenCalledWith('/game/build');
    expect(deps.openPath).not.toHaveBeenCalled();
  });

  it('only shows a link named like a document that leads to a program', async () => {
    const deps = computer(async () => '/game/tools/setup.exe');
    await openProjectFile({ path: '/game/notes.md', show: false }, deps);
    expect(deps.showItemInFolder).toHaveBeenCalledWith('/game/tools/setup.exe');
    expect(deps.openPath).not.toHaveBeenCalled();
  });

  it('opens nothing the host refuses, or a request it cannot read', async () => {
    const deps = computer(async () => {
      throw new Error('/etc/passwd is not in this project’s folders.');
    });
    await expect(
      openProjectFile({ path: '/etc/passwd', show: false }, deps),
    ).rejects.toThrow('not in this project');
    await expect(openProjectFile('/etc/passwd', deps)).rejects.toThrow(
      'Not a file in a project',
    );
    expect(deps.openPath).not.toHaveBeenCalled();
    expect(deps.showItemInFolder).not.toHaveBeenCalled();
  });

  it('says when the computer could not open it', async () => {
    const deps = computer(async (path) => path);
    deps.openPath.mockResolvedValue('No app for .xyz');
    await expect(
      openProjectFile({ path: '/game/a.xyz', show: false }, deps),
    ).rejects.toThrow('Could not open /game/a.xyz: No app for .xyz');
  });
});
