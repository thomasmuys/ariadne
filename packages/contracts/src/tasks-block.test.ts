import { describe, expect, it } from 'vitest';
import {
  ALL_TASKS_BLOCK,
  tasksBlockFilter,
  tasksBlockFromHref,
  tasksBlockHref,
} from './tasks-block.ts';

const EPIC = '6f1d1f8e-2a4b-4c3d-9e8f-0a1b2c3d4e5f';
const PROJECT = '0b9c8d7e-6f5a-4b3c-8d2e-1f0a9b8c7d6e';

describe('tasks block filter', () => {
  it('keeps valid fields and shows everything for the rest', () => {
    expect(
      tasksBlockFilter({
        layout: 'board',
        project: PROJECT,
        status: 'sideways',
        label: 42,
        epic: 'none',
      }),
    ).toEqual({
      layout: 'board',
      project: PROJECT,
      status: 'any',
      label: 'any',
      epic: 'none',
    });
  });

  it('refuses `none` as a project', () => {
    expect(tasksBlockFilter({ project: 'none' }).project).toBe('any');
  });

  it('writes only what differs from showing everything', () => {
    expect(tasksBlockHref(ALL_TASKS_BLOCK)).toBe('ariadne:tasks');
    expect(
      tasksBlockHref({ ...ALL_TASKS_BLOCK, status: 'open', epic: EPIC }),
    ).toBe(`ariadne:tasks?status=open&epic=${EPIC}`);
  });

  it('reads back what it writes', () => {
    const filter = {
      layout: 'board',
      project: PROJECT,
      status: 'doing',
      label: 'none',
      epic: EPIC,
    } as const;
    expect(tasksBlockFromHref(tasksBlockHref(filter))).toEqual(filter);
  });

  it('reads only its own links, and drops what it does not know', () => {
    expect(tasksBlockFromHref('ariadne:task/x')).toBeUndefined();
    expect(tasksBlockFromHref('ariadne:tasksy')).toBeUndefined();
    expect(tasksBlockFromHref('https://example.com')).toBeUndefined();
    expect(tasksBlockFromHref('ariadne:tasks?status=open&colour=red')).toEqual({
      ...ALL_TASKS_BLOCK,
      status: 'open',
    });
    expect(
      tasksBlockFromHref(`ariadne:tasks?epic=${'a'.repeat(2000)}`),
    ).toBeUndefined();
  });
});
