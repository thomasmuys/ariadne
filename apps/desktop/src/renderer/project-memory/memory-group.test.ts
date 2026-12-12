// @vitest-environment happy-dom
import type { Project, ProjectMemory } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectSettingsContext } from '../project-settings/group.ts';
import { fakeMemory } from './fake-memory.ts';
import { memoryGroup } from './memory-group.ts';

const project = (fields: Partial<Project> = {}): Project =>
  ({
    id: 'game',
    name: 'Game',
    archivedAt: null,
    ...fields,
  }) as Project;

const state: ProjectMemory = {
  projectId: 'game',
  pageId: 'p1',
  chars: 30,
  lines: 2,
  cut: false,
  usePersonal: true,
  newNotes: 0,
};

function mount() {
  const memory = fakeMemory();
  const redraw = vi.fn();
  const onError = vi.fn();
  const part = memoryGroup.mount({
    memory: memory.follower,
    redraw,
    onError,
  } as unknown as ProjectSettingsContext);
  part.show?.();
  const draw = (p = project()) => {
    document.body.replaceChildren(...part.draw(p));
    return document.querySelector<HTMLInputElement>('input[type=checkbox]')!;
  };
  return { memory, redraw, draw, part };
}

describe('Settings › Projects › Memory', () => {
  it('switches Use my Memory in this project, and redraws as the host tells', async () => {
    const { memory, redraw, draw } = mount();
    // Until the host answers, the switch waits.
    expect(draw().disabled).toBe(true);
    memory.tell(state);
    expect(redraw).toHaveBeenCalled();
    const box = draw();
    expect(box.checked).toBe(true);
    expect(box.closest('label')?.textContent).toBe(
      'Use my Memory in this project',
    );
    expect(document.body.textContent).toContain(
      '2 lines, kept in mind in every chat and run',
    );
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    // Shown as asked while the answer is on its way.
    expect(draw().checked).toBe(false);
    await Promise.resolve();
    expect(memory.switched).toEqual([{ projectId: 'game', use: false }]);
    expect(draw().checked).toBe(false);
  });

  it('keeps an archived project’s switch as it is', () => {
    const { memory, draw } = mount();
    memory.tell(state);
    expect(
      draw(project({ archivedAt: '2026-12-12T09:00:00.000Z' })).disabled,
    ).toBe(true);
  });
});
