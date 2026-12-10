import type { Task } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { taskPrompt, taskRunTarget } from './task-prompt.ts';

describe('task prompt', () => {
  it('starts with the key and title and adds the description', () => {
    expect(taskPrompt({ key: 'T-7', title: ' Jump ' })).toBe(
      'Work on task T-7: Jump',
    );
    expect(
      taskPrompt({ key: 'T-7', title: '' }, '\n# Notes\n\nHigher.\n'),
    ).toBe('Work on task T-7: Untitled\n\n# Notes\n\nHigher.');
    expect(
      taskPrompt({ key: 'T-7', title: 'x' }, 'a'.repeat(200_000)),
    ).toHaveLength(100_000);
  });
});

describe('task run target', () => {
  const task = {
    id: '00000000-0000-4000-a000-000000000007',
    key: 'T-7',
    title: 'Jump',
    projectId: '00000000-0000-4000-a000-0000000000p1',
  } as Task;

  it('fills the form with the title, then the description', async () => {
    const target = taskRunTarget(task, () =>
      Promise.resolve({ markdown: 'Higher.' }),
    );
    expect(target).toMatchObject({
      start: {
        projectId: task.projectId,
        task: { id: task.id, key: 'T-7', title: 'Jump' },
        prompt: 'Work on task T-7: Jump',
      },
    });
    const start = target && 'start' in target ? target.start : undefined;
    expect(await start?.fullPrompt).toBe('Work on task T-7: Jump\n\nHigher.');
  });

  it('keeps the short prompt when the description fails to load', async () => {
    const target = taskRunTarget(task, () => Promise.reject(new Error('x')));
    const start = target && 'start' in target ? target.start : undefined;
    expect(await start?.fullPrompt).toBeUndefined();
  });

  it('starts nothing for a task in no project', () => {
    expect(
      taskRunTarget({ ...task, projectId: null }, () =>
        Promise.resolve({ markdown: '' }),
      ),
    ).toBeUndefined();
  });
});
