// @vitest-environment happy-dom
import type { Project, TaskLabel } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { task } from '../../tasks/tasks-test-setup.ts';
import { keyChoices, matchingChoices } from './key-choices.ts';

const labels: TaskLabel[] = [
  { id: 'l1', name: 'Bug', color: 'red' },
  { id: 'l2', name: 'Docs', color: 'blue' },
];
const projects = [{ id: 'p1', name: 'Cave Game', icon: '' }] as Project[];

describe('keyChoices', () => {
  it('marks what one task has now', () => {
    const one = { ...task('A', 'doing', 0), priority: 'high' as const };
    const status = keyChoices('status', { tasks: [one], labels, projects });
    expect(status.filter((c) => c.current).map((c) => c.value)).toEqual([
      'status:doing',
    ]);
    const project = keyChoices('project', { tasks: [one], labels, projects });
    expect(project.map((c) => [c.text, c.current ?? false])).toEqual([
      ['No project', true],
      ['Cave Game', false],
    ]);
  });

  it('lists each label of one task once, to put on or take off', () => {
    const one = { ...task('A', 'todo', 0), labels: ['l2'] };
    expect(keyChoices('label', { tasks: [one], labels, projects })).toEqual([
      { value: 'label+:l1', text: 'Bug', current: false },
      { value: 'label-:l2', text: 'Docs', current: true },
    ]);
  });

  it('offers labels to add and to take off on several tasks', () => {
    const tasks = [task('A', 'todo', 0), task('B', 'todo', 1)];
    const choices = keyChoices('label', { tasks, labels, projects });
    expect(choices.map((c) => `${c.group}: ${c.text}`)).toEqual([
      'Add: Bug',
      'Add: Docs',
      'Take off: Bug',
      'Take off: Docs',
    ]);
    expect(choices.some((c) => c.current)).toBe(false);
  });
});

describe('matchingChoices', () => {
  const projectsToo = [
    ...projects,
    { id: 'p2', name: 'Home', icon: '' },
  ] as Project[];
  const choices = keyChoices('project', {
    tasks: [task('A', 'todo', 0)],
    labels,
    projects: projectsToo,
  });

  it('keeps the choices whose words start with what was typed', () => {
    const texts = (typed: string) =>
      matchingChoices(choices, typed).map((c) => c.text);
    expect(texts('')).toEqual(['No project', 'Cave Game', 'Home']);
    expect(texts('ga ca')).toEqual(['Cave Game']);
    expect(texts('ho')).toEqual(['Home']);
    expect(texts('zzz')).toEqual([]);
  });
});
