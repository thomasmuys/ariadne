// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TaskStatus } from '@ariadne/contracts';
import { createPicker } from '../picker/picker.ts';
import {
  duePill,
  priorityChoices,
  statusHead,
  statusMark,
  statusToggle,
} from './task-marks.ts';

const key = (target: Element, name: string) =>
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key: name, bubbles: true }),
  );
const shownIcon = (target: Element) =>
  target.querySelector('.picker-icon')?.getAttribute('data-icon');

afterEach(() => {
  document.body.replaceChildren();
});

describe('status circle', () => {
  function setup(status: TaskStatus) {
    const moves: TaskStatus[] = [];
    const mark = statusMark({ key: 'T-4', status }, (to) => moves.push(to));
    document.body.append(mark);
    mark.focus();
    return { mark, moves };
  }

  it('shows only the icon and keeps the status in words for screen readers', () => {
    const { mark } = setup('doing');
    expect(shownIcon(mark)).toBe('statusDoing');
    expect(mark.classList.contains('icon-only')).toBe(true);
    expect(mark.textContent).toBe('Doing');
    expect(mark.getAttribute('aria-label')).toBe('T-4 status');
    expect(mark.title).toContain('Doing');
  });

  it('finishes with Space, and reopens a done task, without opening its menu', () => {
    const open = setup('todo');
    key(open.mark, ' ');
    expect(open.moves).toEqual(['done']);
    expect(open.mark.open).toBe(false);
    document.body.replaceChildren();
    const done = setup('done');
    key(done.mark, ' ');
    expect(done.moves).toEqual(['todo']);
  });

  it('opens its menu of statuses with icons on Enter, and moves on a pick', () => {
    const { mark, moves } = setup('todo');
    key(mark, 'Enter');
    expect(mark.open).toBe(true);
    const options = [...document.querySelectorAll('[role="option"]')];
    expect(options.map((o) => o.textContent)).toEqual([
      'To do',
      'Doing',
      'Done',
    ]);
    expect(options.map((o) => shownIcon(o))).toEqual([
      'statusTodo',
      'statusDoing',
      'statusDone',
    ]);
    key(mark, 'ArrowDown');
    key(mark, 'Enter');
    expect(moves).toEqual(['doing']);
    expect(shownIcon(mark)).toBe('statusDoing');
  });

  it('leaves letters to the view while closed', () => {
    const { mark } = setup('todo');
    const event = new KeyboardEvent('keydown', {
      key: 'j',
      bubbles: true,
      cancelable: true,
    });
    mark.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(mark.open).toBe(false);
    expect(mark.dataset.letters).toBe('off');
  });
});

describe('status toggle', () => {
  it('finishes an open task and reopens a done one', () => {
    const finish = vi.fn();
    const open = statusToggle({ key: 'T-1', status: 'doing' }, finish);
    expect(open.getAttribute('aria-label')).toBe('Finish T-1');
    expect(open.getAttribute('aria-pressed')).toBe('false');
    expect(open.querySelector('[data-icon]')!.getAttribute('data-icon')).toBe(
      'statusDoing',
    );
    open.click();
    expect(finish).toHaveBeenLastCalledWith(true);
    const done = statusToggle({ key: 'T-1', status: 'done' }, finish);
    expect(done.getAttribute('aria-label')).toBe('Reopen T-1');
    done.click();
    expect(finish).toHaveBeenLastCalledWith(false);
  });
});

describe('status group head', () => {
  it('names the status with its icon and count, and adds there from +', () => {
    const add = vi.fn();
    const title = document.createElement('h2');
    const head = statusHead('doing', title, add);
    head.setCount('2 of 5');
    expect(title.textContent).toBe('Doing 2 of 5');
    expect(title.querySelector('[data-icon="statusDoing"]')).not.toBeNull();
    const plus = head.element.querySelector<HTMLButtonElement>('button')!;
    expect(plus.getAttribute('aria-label')).toBe('Add a task to Doing');
    plus.click();
    expect(add).toHaveBeenCalledWith('doing');
  });

  it('has no + where nothing can be added', () => {
    const head = statusHead('done', document.createElement('h3'));
    expect(head.element.querySelector('button')).toBeNull();
  });
});

describe('priority and due date', () => {
  it('gives each priority its bars beside the word', () => {
    const picker = createPicker({ choices: priorityChoices(), value: 'high' });
    expect(shownIcon(picker)).toBe('priorityHigh');
    expect(picker.textContent).toBe('High');
    picker.value = 'none';
    expect(shownIcon(picker)).toBe('priorityNone');
    expect(picker.querySelectorAll('.picker-icon')).toHaveLength(1);
  });

  it('shows a date as a pill that says Due to screen readers, in danger once past', () => {
    const later = duePill('2026-12-24', '2026-12-11', 'x');
    expect(later.textContent).toMatch(/^Due (24 Dec|Dec 24)$/);
    expect(later.dataset.overdue).toBeUndefined();
    const past = duePill('2026-12-09', '2026-12-11', 'x');
    expect(past.dataset.overdue).toBe('true');
  });
});
