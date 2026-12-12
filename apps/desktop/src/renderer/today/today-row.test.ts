// @vitest-environment happy-dom
import type { Task } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createTodayRow, TASK_DRAG_TYPE, todayText } from './today-row.ts';

const planned = (status: Task['status'], day = '2026-12-11') =>
  ({ status, today: { day, position: 0 }, key: 'T-1' }) as Task;

function setup() {
  document.body.innerHTML =
    '<button id="open-today" class="nav-row"><span>Today</span><kbd>Ctrl D</kbd></button>';
  const row = document.querySelector<HTMLButtonElement>('#open-today')!;
  const add = vi.fn();
  return { row, add, today: createTodayRow(row, { add }) };
}

/** A drag event carrying `data`; happy-dom has no DataTransfer of its own. */
function dragEvent(type: string, data: Record<string, string>): DragEvent {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, {
    dataTransfer: {
      types: Object.keys(data),
      getData: (kind: string) => data[kind] ?? '',
      dropEffect: 'none',
    },
  });
  return event as DragEvent;
}

describe('the Today row', () => {
  it('counts the open tasks in Today, before the key hint', () => {
    const t = setup();
    const badge = t.row.querySelector<HTMLElement>('.nav-badge')!;
    expect(badge.previousElementSibling?.tagName).toBe('KBD');
    t.today.render([], '2026-12-11');
    expect(badge.hidden).toBe(true);
    expect(t.row.hasAttribute('aria-description')).toBe(false);
    t.today.render(
      [
        planned('todo'),
        planned('doing'),
        planned('done'),
        planned('todo', '2026-12-09'),
        planned('done', '2026-12-09'),
      ],
      '2026-12-11',
    );
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe('3');
    expect(t.row.getAttribute('aria-description')).toBe('3 tasks left today');
    expect(todayText(1)).toBe('1 task left today');
  });

  it('takes a task dropped on it, and nothing else', () => {
    const t = setup();
    const over = dragEvent('dragover', { [TASK_DRAG_TYPE]: 'id-1' });
    t.row.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    expect(t.row.classList.contains('drop-target')).toBe(true);
    t.row.dispatchEvent(dragEvent('drop', { [TASK_DRAG_TYPE]: 'id-1' }));
    expect(t.add).toHaveBeenCalledWith('id-1');
    expect(t.row.classList.contains('drop-target')).toBe(false);

    const text = dragEvent('dragover', { 'text/plain': 'hello' });
    t.row.dispatchEvent(text);
    expect(text.defaultPrevented).toBe(false);
    t.row.dispatchEvent(dragEvent('drop', { 'text/plain': 'hello' }));
    expect(t.add).toHaveBeenCalledTimes(1);
  });
});
