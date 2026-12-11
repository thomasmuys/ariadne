import { describe, expect, it } from 'vitest';
import { placementProblem, type TaskNode } from './tasks.ts';

const node = (
  id: string,
  kind: TaskNode['kind'],
  parentId: string | null = null,
): TaskNode => ({ id, key: `T-${id}`, kind, parentId });

describe('placementProblem', () => {
  const tree = [
    node('1', 'epic'),
    node('2', 'task', '1'),
    node('3', 'task', '2'),
  ];

  it('lets a task become an epic at the top, never inside another task', () => {
    expect(placementProblem(tree, '2', { kind: 'epic', parentId: null })).toBe(
      undefined,
    );
    expect(placementProblem(tree, '3', { kind: 'epic', parentId: '1' })).toBe(
      'An epic cannot sit inside another task.',
    );
    expect(placementProblem(tree, '3', { kind: 'epic', parentId: '9' })).toBe(
      'Parent task not found',
    );
    expect(placementProblem(tree, '2', { kind: 'epic', parentId: '2' })).toBe(
      'An epic cannot sit inside another task.',
    );
  });

  it('keeps the chain at epic, task, subtask', () => {
    expect(placementProblem(tree, '1', { kind: 'task', parentId: null })).toBe(
      'Its tasks have subtasks of their own; only an epic can hold those.',
    );
    expect(placementProblem(tree, '1', { kind: 'task', parentId: '9' })).toBe(
      'Parent task not found',
    );
  });
});
