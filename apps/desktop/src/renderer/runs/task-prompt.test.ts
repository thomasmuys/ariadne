import { describe, expect, it } from 'vitest';
import { taskPrompt } from './task-prompt.ts';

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
