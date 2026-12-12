// @vitest-environment happy-dom
import type { Project } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectSettingsContext } from '../project-settings/group.ts';
import { fakeShared } from './fake-shared.ts';
import { sharedFilesGroup } from './shared-group.ts';

const project = (fields: Partial<Project> = {}): Project =>
  ({
    id: 'game',
    name: 'Game',
    archivedAt: null,
    ...fields,
  }) as Project;

function mount() {
  const shared = fakeShared();
  const redraw = vi.fn();
  const onError = vi.fn();
  const part = sharedFilesGroup.mount({
    shared,
    redraw,
    onError,
  } as unknown as ProjectSettingsContext);
  part.show?.();
  const draw = (p = project()) => {
    document.body.replaceChildren(...part.draw(p));
  };
  const buttons = () =>
    [...document.querySelectorAll('button')].map((b) => b.textContent);
  const press = async (label: string) => {
    [...document.querySelectorAll('button')]
      .find((b) => b.textContent === label)!
      .click();
    await Promise.resolve();
  };
  return { shared, redraw, onError, draw, buttons, press, part };
}

describe('Settings › Projects › Shared files', () => {
  it('waits for the host, then offers to make or choose a folder', async () => {
    const { shared, redraw, draw, buttons, press } = mount();
    draw();
    expect(document.body.textContent).toContain('Checking…');
    shared.tell({ projectId: 'game', state: 'none' });
    expect(redraw).toHaveBeenCalled();
    draw();
    expect(buttons()).toEqual(['Make a shared folder', 'Choose a folder…']);
    await press('Make a shared folder');
    await press('Choose a folder…');
    expect(shared.calls).toEqual(['make:game', 'choose:game']);
  });

  it('shows the folder and its files, with Open, Change and Stop sharing', async () => {
    const { shared, draw, buttons, press } = mount();
    shared.tell({
      projectId: 'game',
      state: 'ready',
      path: '/docs/Ariadne/Game',
      files: 24,
      more: false,
    });
    draw();
    expect(document.querySelector('.folder-path')?.textContent).toBe(
      '/docs/Ariadne/Game',
    );
    expect(document.body.textContent).toContain('24 files');
    expect(buttons()).toEqual(['Open folder', 'Change…', 'Stop sharing']);
    await press('Open folder');
    await press('Stop sharing');
    expect(shared.calls).toEqual(['open:game', 'stop:game']);
  });

  it('says a folder that went is not found, with Make it again and Find it', async () => {
    const { shared, draw, buttons, press } = mount();
    shared.tell({ projectId: 'game', state: 'missing', path: '/gone' });
    draw();
    expect(document.querySelector('.badge')?.textContent).toBe(
      'Folder not found',
    );
    expect(buttons()).toEqual(['Make it again', 'Find it…', 'Stop sharing']);
    await press('Make it again');
    await press('Find it…');
    expect(shared.calls).toEqual(['make:game', 'choose:game']);
  });

  it('marks a button busy until its answer comes, and reports a failure', async () => {
    const { shared, onError, draw } = mount();
    shared.tell({ projectId: 'game', state: 'none' });
    let fail: (error: Error) => void = () => {};
    shared.make = () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      });
    draw();
    const make = document.querySelector('button')!;
    make.click();
    expect(make.disabled).toBe(true);
    expect(make.getAttribute('aria-busy')).toBe('true');
    fail(new Error('Disk full'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onError).toHaveBeenCalledWith(new Error('Disk full'));
    expect(make.disabled).toBe(false);
  });

  it('changes nothing for an archived project', () => {
    const { shared, draw, buttons } = mount();
    shared.tell({ projectId: 'game', state: 'none' });
    draw(project({ archivedAt: '2026-12-12T09:00:00.000Z' }));
    expect(buttons()).toEqual([]);
    expect(document.body.textContent).toContain('Restore the project');
  });
});
