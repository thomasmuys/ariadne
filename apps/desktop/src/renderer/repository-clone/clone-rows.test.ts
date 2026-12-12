// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@ariadne/contracts';
import { createCloneRows } from './clone-rows.ts';
import { fakeClones } from './fake-clones.ts';
import { testClone } from './test-clone.ts';

const PROJECT = {
  id: '00000000-0000-4000-a000-000000000001',
  name: 'Game',
} as Project;

function setup() {
  const clones = fakeClones();
  const after = document.createElement('button');
  const rows = createCloneRows({
    clones,
    onError: (error) => {
      throw error;
    },
    focusAfter: () => after.focus(),
  });
  const list = rows.element(PROJECT);
  document.body.append(list, after);
  const buttons = () =>
    [...list.querySelectorAll('button')].map((b) => b.textContent);
  return { clones, rows, list, after, buttons };
}

afterEach(() => document.body.replaceChildren());

describe('clone rows in Settings › Projects', () => {
  it('shows a clone at work with its progress and Cancel, updated in place', () => {
    const t = setup();
    expect(t.list.hidden).toBe(true);
    t.clones.tell([testClone()]);
    expect(t.list.hidden).toBe(false);
    expect(t.list.textContent).toContain(
      'Cloning game: Downloading 37% · 1.2 MiB, 2.0 MiB/s',
    );
    const cancel = t.list.querySelector('button')!;
    cancel.focus();
    t.clones.tell([testClone({ percent: 80 })]);
    expect(t.list.querySelector('button')).toBe(cancel);
    expect(document.activeElement).toBe(cancel);
    expect(t.list.querySelector('progress')!.value).toBe(80);
    cancel.click();
    expect(t.clones.calls).toEqual([`cancel:${testClone().id}`]);
    expect(cancel.textContent).toBe('Cancelling…');
  });

  it('shows a failed clone with its fix and Dismiss, and leaves out other projects’ and ended ones', () => {
    const t = setup();
    t.clones.tell([
      testClone({
        state: 'failed',
        problem: { kind: 'access', message: 'Work can’t get game.' },
      }),
      testClone({ id: '00000000-0000-4000-8000-00000000c0c1', state: 'done' }),
      testClone({
        id: '00000000-0000-4000-8000-00000000c0c2',
        projectId: '00000000-0000-4000-a000-000000000002',
      }),
    ]);
    expect(t.list.querySelectorAll('li')).toHaveLength(1);
    expect(t.list.textContent).toContain('Work can’t get game.');
    expect(t.buttons()).toEqual(['Sign in as Work', 'Dismiss']);
    const add = document.createElement('button');
    add.id = 'project-settings-add-repository';
    document.body.append(add);
    let opener: HTMLElement | null = null;
    t.clones.fix = (_project, clone, given) => {
      t.clones.calls.push(`fix:${clone.id}`);
      opener = given;
    };
    t.list.querySelector<HTMLButtonElement>('button')!.click();
    expect(t.clones.calls).toEqual([`fix:${testClone().id}`]);
    expect(opener).toBe(add);
  });

  it('lets Cancel be pressed again when stopping the clone failed', async () => {
    const errors: unknown[] = [];
    const clones = fakeClones();
    clones.follower.cancel = () => Promise.reject(new Error('Host gone'));
    const list = createCloneRows({
      clones,
      onError: (error) => errors.push(error),
      focusAfter: () => {},
    }).element(PROJECT);
    document.body.append(list);
    clones.tell([testClone()]);
    const cancel = list.querySelector('button')!;
    cancel.click();
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(cancel.disabled).toBe(false);
    expect(cancel.textContent).toBe('Cancel');
  });

  it('moves the keyboard to Add repository… when its row goes', () => {
    const t = setup();
    t.clones.tell([testClone({ state: 'failed', problem: null })]);
    const dismiss = [...t.list.querySelectorAll('button')].at(-1)!;
    dismiss.focus();
    dismiss.click();
    expect(t.list.hidden).toBe(true);
    expect(document.activeElement).toBe(t.after);
  });
});
