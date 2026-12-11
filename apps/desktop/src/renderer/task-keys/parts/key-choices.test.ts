// @vitest-environment happy-dom
import type { Project, TaskLabel } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { task } from '../../tasks-test-setup.ts';
import { keyChoices, matchingChoices } from './key-choices.ts';

const labels: TaskLabel[] = [
  { id: 'l1', name: 'Bug', color: 'red' },
  { id: 'l2', name: 'Docs', color: 'blue' },
];
const projects = [{ id: 'p1', name: 'Cave Game', icon: '' }] as Project[];
// Thursday 10 December 2026.
const when = { today: '2026-12-10', now: new Date(2026, 11, 10, 10) };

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
  const due = keyChoices('due', {
    tasks: [task('A', 'todo', 0)],
    labels,
    projects,
  });

  it('keeps the choices whose words start with what was typed', () => {
    const texts = (typed: string) =>
      matchingChoices('due', due, typed, when).map((c) => c.text);
    expect(texts('')).toEqual([
      'Today',
      'Tomorrow',
      'Next Monday',
      'In a week',
      'No due date',
    ]);
    expect(texts('no')).toEqual(['No due date']);
    expect(texts('ne mon')).toEqual(['Next Monday']);
    expect(texts('zzz')).toEqual([]);
  });

  it('offers a day typed in words that match no choice, for due dates only', () => {
    const [first, ...rest] = matchingChoices('due', due, 'fri', when);
    expect(first?.value).toBe('due:2026-12-11');
    expect(first?.text).toContain('2026-12-11');
    expect(rest).toEqual([]);
    // "Tomorrow" is a choice already.
    expect(
      matchingChoices('due', due, 'tomorrow', when).map((c) => c.value),
    ).toEqual(['due:tomorrow']);
    const status = keyChoices('status', {
      tasks: [task('A', 'todo', 0)],
      labels,
      projects,
    });
    expect(matchingChoices('status', status, 'fri', when)).toEqual([]);
  });
});
