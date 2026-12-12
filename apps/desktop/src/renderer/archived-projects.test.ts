import type { Project } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  inArchivedProject,
  outsideArchived,
  projectLabel,
  splitArchived,
} from './archived-projects.ts';
import { pagesOf } from './page-tree/tree.ts';

const project = (id: string, archived = false) =>
  ({
    id,
    name: id.toUpperCase(),
    icon: '',
    position: 1,
    archivedAt: archived ? '2026-12-11T10:00:00.000Z' : null,
  }) as Project;

describe('archived projects', () => {
  const a = project('a');
  const old = project('old', true);
  const items = [
    { id: 1, projectId: 'a' },
    { id: 2, projectId: 'old' },
    { id: 3, projectId: null },
  ];

  it('splits the host list into projects in use and archived ones', () => {
    expect(splitArchived([a, old])).toEqual({ active: [a], archived: [old] });
    // In rail order, as a restored project's place says.
    const b = { ...project('b'), position: 0 };
    expect(splitArchived([{ ...a, position: 2 }, b]).active[0]).toBe(b);
  });

  it('leaves out the items of archived projects only', () => {
    expect(outsideArchived(items, [old]).map((i) => i.id)).toEqual([1, 3]);
    // Nothing archived: the same list, not a copy.
    expect(outsideArchived(items, [])).toBe(items);
  });

  it('lists all but archived pages under All projects, and a chosen one in full', () => {
    const pages = items.map((i) => ({ ...i, id: String(i.id) })) as never[];
    const ids = (shown: { id: string }[]) => shown.map((p) => p.id);
    expect(ids(pagesOf(pages, undefined, [old]))).toEqual(['1', '3']);
    expect(ids(pagesOf(pages, 'old', [old]))).toEqual(['2']);
  });

  it('names an archived project as such', () => {
    expect(projectLabel(a)).toBe('A');
    expect(projectLabel({ ...old, icon: '🎮' })).toBe('🎮 OLD (archived)');
  });

  it('finds the Recent pages of archived projects', () => {
    const shell = {
      archivedProjects: [old],
      pagesById: new Map([
        ['p1', { projectId: 'old' }],
        ['p2', { projectId: 'a' }],
      ]),
    };
    expect(inArchivedProject(shell, { kind: 'page', id: 'p1' })).toBe(true);
    expect(inArchivedProject(shell, { kind: 'page', id: 'p2' })).toBe(false);
    expect(inArchivedProject(shell, { kind: 'conversation', id: 'p1' })).toBe(
      false,
    );
  });

  it('finds the tasks of archived projects once tasks are known', () => {
    const shell = {
      archivedProjects: [old],
      pagesById: new Map<string, { projectId: string | null }>(),
      taskList: [{ id: 't1', projectId: 'old' }],
    };
    expect(inArchivedProject(shell, { kind: 'task', id: 't1' })).toBe(true);
    expect(inArchivedProject(shell, { kind: 'task', id: 't2' })).toBe(false);
  });
});
