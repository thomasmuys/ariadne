import { describe, expect, it } from 'vitest';
import {
  blockedTasks,
  blockProblem,
  MAX_BLOCKERS,
  openBlockers,
} from './task-blocks.ts';

const node = (id: string, blockedBy: string[] = [], status = 'todo') => ({
  id,
  key: `T-${id}`,
  blockedBy,
  status,
});

describe('blockProblem', () => {
  const tasks = [node('1'), node('2', ['1']), node('3', ['2']), node('4')];

  it('lets a task block another, or one it blocks already', () => {
    expect(blockProblem(tasks, '4', '1')).toBeUndefined();
    expect(blockProblem(tasks, '1', '2')).toBeUndefined();
    expect(blockProblem(tasks, '1', '3')).toBeUndefined();
  });

  it('refuses a task blocking itself or a task that blocks it', () => {
    expect(blockProblem(tasks, '1', '1')).toBe('A task cannot block itself.');
    expect(blockProblem(tasks, '2', '1')).toBe('T-1 blocks T-2 already.');
    expect(blockProblem(tasks, '3', '1')).toBe('T-1 blocks T-3 already.');
    expect(blockProblem(tasks, '9', '1')).toBe('Task not found');
  });

  it('stops at a loop already stored instead of walking it forever', () => {
    const loop = [node('1', ['2']), node('2', ['1']), node('3')];
    expect(blockProblem(loop, '1', '3')).toBeUndefined();
  });

  it('caps the blockers of one task', () => {
    const many = Array.from({ length: MAX_BLOCKERS }, (_, i) => `b${i}`);
    const full = [node('x', many), node('y'), ...many.map((id) => node(id))];
    expect(blockProblem(full, 'y', 'x')).toBe('T-x has 50 blockers already.');
    expect(blockProblem(full, 'b0', 'x')).toBeUndefined();
  });
});

describe('openBlockers and blockedTasks', () => {
  const tasks = [
    node('1'),
    node('2', [], 'done'),
    node('3', ['1', '2']),
    node('4', ['2']),
  ];

  it('names only the blockers that are not done', () => {
    expect(openBlockers(tasks, node('3', ['1', '2'])).map((t) => t.id)).toEqual(
      ['1'],
    );
    expect(openBlockers(tasks, node('4', ['2']))).toEqual([]);
  });

  it('finds the tasks a task blocks', () => {
    expect(blockedTasks(tasks, '2').map((t) => t.id)).toEqual(['3', '4']);
    expect(blockedTasks(tasks, '4')).toEqual([]);
  });
});
