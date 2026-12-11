import type { Project } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  dropIndex,
  movedProjects,
  stepIndex,
  tileChoices,
} from './rail-moves.ts';

const project = (name: string, position: number, pinned = false): Project => ({
  id: name,
  name,
  icon: '',
  color: null,
  pinned,
  position,
  folders: [],
  ai: null,
  identityId: null,
  cloudRuns: false,
  codexCloudRuns: false,
  archivedAt: null,
  createdAt: '2026-12-10T00:00:00.000Z',
  updatedAt: '2026-12-10T00:00:00.000Z',
});

// Rail order: B (pinned), then A, C, D.
const projects = [
  project('A', 0),
  project('B', 1, true),
  project('C', 2),
  project('D', 3),
];
const byName = (name: string) => projects.find((p) => p.name === name)!;
const labels = (name: string) =>
  tileChoices(projects, byName(name)).map((choice) => choice.label);

describe('tileChoices', () => {
  it('pins an unpinned project and moves it only where its list has room', () => {
    expect(labels('A')).toEqual([
      'Pin to top',
      'Move down',
      'Archive project',
      'Edit project…',
    ]);
    expect(labels('C')).toEqual([
      'Pin to top',
      'Move up',
      'Move down',
      'Archive project',
      'Edit project…',
    ]);
    expect(labels('D')).toEqual([
      'Pin to top',
      'Move up',
      'Archive project',
      'Edit project…',
    ]);
  });

  it('unpins a pinned project, alone in its list', () => {
    expect(labels('B')).toEqual(['Unpin', 'Archive project', 'Edit project…']);
  });
});

describe('dropIndex', () => {
  it('counts the place among all projects, without the moved one', () => {
    expect(dropIndex(projects, 'D', 'A', false)).toBe(0);
    expect(dropIndex(projects, 'A', 'D', true)).toBe(3);
    expect(dropIndex(projects, 'A', 'C', false)).toBe(1);
  });

  it('gives nothing for the same project or an unknown one', () => {
    expect(dropIndex(projects, 'A', 'A', true)).toBeUndefined();
    expect(dropIndex(projects, 'X', 'A', true)).toBeUndefined();
    expect(dropIndex(projects, 'A', 'X', true)).toBeUndefined();
  });
});

describe('stepIndex', () => {
  it('moves past the next project in its own list, skipping pinned ones', () => {
    // C up goes before A, though pinned B sits between them by position.
    expect(stepIndex(projects, byName('C'), -1)).toBe(0);
    expect(stepIndex(projects, byName('A'), 1)).toBe(2);
    expect(stepIndex(projects, byName('D'), 1)).toBeUndefined();
    expect(stepIndex(projects, byName('B'), -1)).toBeUndefined();
  });
});

describe('movedProjects', () => {
  it('puts the project at its new place and numbers them again', () => {
    const moved = movedProjects(projects, 'D', 0);
    expect(moved.map((p) => [p.name, p.position])).toEqual([
      ['D', 0],
      ['A', 1],
      ['B', 2],
      ['C', 3],
    ]);
  });
});
