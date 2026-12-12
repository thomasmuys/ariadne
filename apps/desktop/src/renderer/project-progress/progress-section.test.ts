// @vitest-environment happy-dom
import type { Task } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { progressSection } from './progress-section.ts';

const task = (title: string, fields: Partial<Task> = {}) =>
  ({
    id: `id-${title}`,
    key: `T-${title.length}`,
    title,
    status: 'todo',
    ...fields,
  }) as Task;

const texts = (root: HTMLElement, selector: string) =>
  [...root.querySelectorAll(selector)].map((node) => node.textContent);

describe('progressSection', () => {
  it('shows done against open, a bar per epic and what is due, each opening its task', () => {
    const openTask = vi.fn();
    const levels = task('Levels', { kind: 'epic' });
    const section = progressSection({
      progress: {
        done: 3,
        total: 8,
        epics: [{ epic: levels, done: 2, total: 5 }],
        due: [
          task('Late', { dueDate: '2026-12-08' }),
          task('Soon', { dueDate: '2026-12-11' }),
        ],
      },
      today: '2026-12-10',
      openTask,
    });
    expect(texts(section, '.home-progress-summary')).toEqual([
      '3 of 8 tasks done · 5 open',
    ]);
    expect(
      section
        .querySelector('.home-progress-summary progress')
        ?.getAttribute('aria-label'),
    ).toBe('Tasks: 3 of 8 done');
    expect(texts(section, '[aria-label="Epics"] .home-progress-count')).toEqual(
      ['2/5'],
    );
    expect(
      section
        .querySelector('[aria-label="Epics"] progress')
        ?.getAttribute('aria-label'),
    ).toBe('Levels: 2 of 5 done');
    expect(texts(section, 'h3')).toEqual(['Due this week 2']);
    // The day itself is in the system's language.
    expect(texts(section, '.home-due')).toEqual([
      expect.stringMatching(/^Overdue, .*8/),
      'Tomorrow',
    ]);
    expect(texts(section, '.home-due.overdue')).toHaveLength(1);
    section
      .querySelector<HTMLButtonElement>('[aria-label="Epics"] button')!
      .click();
    expect(openTask).toHaveBeenCalledWith(levels.id);
  });

  it('says when tasks are loading, when there are none, and when nothing is due', () => {
    const openTask = vi.fn();
    const today = '2026-12-10';
    expect(
      progressSection({ progress: undefined, today, openTask }).textContent,
    ).toBe('ProgressLoading…');
    expect(
      progressSection({
        progress: { done: 0, total: 0, epics: [], due: [] },
        today,
        openTask,
      }).querySelector('.hint')?.textContent,
    ).toBe('No tasks yet. Tasks you add to this project show here.');
    expect(
      progressSection({
        progress: { done: 1, total: 1, epics: [], due: [] },
        today,
        openTask,
      }).querySelector('.hint')?.textContent,
    ).toBe('Nothing due.');
  });
});
