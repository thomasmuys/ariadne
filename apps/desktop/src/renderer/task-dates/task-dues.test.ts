// @vitest-environment happy-dom
import type { Task } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { Asked } from '../latest-answer.ts';
import type { NoticeAction } from '../notice.ts';
import { task } from '../tasks/tasks-test-setup.ts';
import { createTaskDues, saveWithHost } from './task-dues.ts';

const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
};

/** A store whose saves wait until the test answers them. */
function setup(start: string | null = '2026-12-15') {
  let stored: Task = { ...task('Write report', 'todo', 0), dueDate: start };
  /** The view's own copy, which only the newest answer changes. */
  let shown = stored;
  const sends: {
    due: string | null;
    sent: Asked;
    answer(): void;
    refuse(): void;
  }[] = [];
  const told: { text: string; undo: NoticeAction }[] = [];
  const errors: unknown[] = [];
  const reload = vi.fn(async () => {
    shown = stored;
  });
  const changed = vi.fn();
  const dues = createTaskDues({
    save: (_task, due, sent) =>
      new Promise((resolve, reject) => {
        // The host stores each change as it comes.
        stored = { ...stored, dueDate: due };
        const saved = stored;
        sends.push({
          due,
          sent,
          answer: () => {
            if (!sent.stale()) shown = saved;
            resolve();
          },
          refuse: () => {
            stored = { ...stored, dueDate: shown.dueDate };
            reject(new Error('refused'));
          },
        });
      }),
    reload,
    tell: (text, undo) => told.push({ text, undo }),
    onError: (error) => errors.push(error),
    changed,
  });
  return {
    dues,
    sends,
    told,
    errors,
    reload,
    changed,
    shown: () => shown,
    due: () => dues.dueOf(shown),
  };
}

describe('task dues', () => {
  it('shows a move at once, says so, and keeps it once the host answers', async () => {
    const t = setup();
    t.dues.move(t.shown(), '2026-12-18');
    expect(t.due()).toBe('2026-12-18');
    expect(t.changed).toHaveBeenCalled();
    expect(t.told[0]?.text).toMatch(/^T-\d+ is due Friday.*18/);
    expect(t.told[0]?.undo.name).toMatch(/^Undo moving T-\d+/);
    t.sends[0]!.answer();
    await settle();
    expect(t.shown().dueDate).toBe('2026-12-18');
    expect(t.due()).toBe('2026-12-18');
  });

  it('moves a task to the date it already has without sending anything', () => {
    const t = setup();
    t.dues.move(t.shown(), '2026-12-15');
    expect(t.sends).toHaveLength(0);
    expect(t.told).toHaveLength(0);
  });

  it('clears a date, and keeps the cleared date while it is on its way', async () => {
    const t = setup();
    t.dues.move(t.shown(), null);
    // Not the stored date: a date on its way may be null.
    expect(t.due()).toBeNull();
    expect(t.told[0]?.text).toMatch(/^T-\d+ has no date\.$/);
    t.sends[0]!.answer();
    await settle();
    expect(t.due()).toBeNull();
  });

  it('keeps the newest date while an older answer lands', async () => {
    const t = setup();
    t.dues.move(t.shown(), '2026-12-16');
    t.dues.move(t.shown(), '2026-12-17');
    expect(t.sends[0]!.sent.stale()).toBe(true);
    expect(t.due()).toBe('2026-12-17');
    t.sends[0]!.answer();
    await settle();
    expect(t.due()).toBe('2026-12-17');
    t.sends[1]!.answer();
    await settle();
    expect(t.due()).toBe('2026-12-17');
    expect(t.shown().dueDate).toBe('2026-12-17');
  });

  it('keeps the newest date when the answers land the other way round', async () => {
    const t = setup();
    t.dues.move(t.shown(), '2026-12-16');
    t.dues.move(t.shown(), '2026-12-17');
    t.sends[1]!.answer();
    await settle();
    expect(t.due()).toBe('2026-12-17');
    // The older answer lands last and is not taken.
    t.sends[0]!.answer();
    await settle();
    expect(t.due()).toBe('2026-12-17');
    expect(t.shown().dueDate).toBe('2026-12-17');
    expect(t.reload).not.toHaveBeenCalled();
  });

  it('undoes a move back to the date before it', async () => {
    const t = setup();
    t.dues.move(t.shown(), '2026-12-18');
    t.sends[0]!.answer();
    await settle();
    t.told[0]!.undo.run();
    expect(t.due()).toBe('2026-12-15');
    expect(t.sends[1]?.due).toBe('2026-12-15');
    t.sends[1]!.answer();
    await settle();
    expect(t.shown().dueDate).toBe('2026-12-15');
  });

  it('undoes a move whose answer has not landed yet', async () => {
    const t = setup();
    t.dues.move(t.shown(), '2026-12-18');
    t.told[0]!.undo.run();
    expect(t.due()).toBe('2026-12-15');
    t.sends[0]!.answer();
    await settle();
    expect(t.due()).toBe('2026-12-15');
    t.sends[1]!.answer();
    await settle();
    expect(t.shown().dueDate).toBe('2026-12-15');
  });

  it('puts a refused move back, reports it and loads the tasks again', async () => {
    const t = setup();
    t.dues.move(t.shown(), '2026-12-18');
    t.sends[0]!.refuse();
    await settle();
    expect(t.errors).toHaveLength(1);
    expect(t.reload).toHaveBeenCalledTimes(1);
    expect(t.due()).toBe('2026-12-15');
  });
});

describe('saveWithHost', () => {
  it('saves with tasks.setFields and takes only the newest answer', async () => {
    const saved = { ...task('A', 'todo', 0), dueDate: '2026-12-18' };
    const call = vi.fn(async () => saved);
    const take = vi.fn();
    const save = saveWithHost({ call } as never, take);
    await save(saved, '2026-12-18', { order: 1, stale: () => false });
    expect(call).toHaveBeenCalledWith('tasks.setFields', {
      id: saved.id,
      dueDate: '2026-12-18',
    });
    expect(take).toHaveBeenCalledWith(saved);
    await save(saved, '2026-12-18', { order: 2, stale: () => true });
    expect(take).toHaveBeenCalledTimes(1);
  });
});
