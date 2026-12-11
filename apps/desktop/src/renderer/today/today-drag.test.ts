// @vitest-environment happy-dom
import type { Task } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTodayDrag } from './today-drag.ts';
import { TASK_DRAG_TYPE } from './today-row.ts';

const task = (n: number) =>
  ({ id: `id-${n}`, key: `T-${n}`, title: `Task ${n}` }) as Task;
const planned = [task(1), task(2), task(3)];

function drag(type: string, target: EventTarget, clientY = 0) {
  const event = new DragEvent(type, { bubbles: true, cancelable: true });
  // happy-dom's DragEvent keeps neither of these from its options.
  const data = new DataTransfer();
  Object.defineProperty(event, 'dataTransfer', { value: data });
  Object.defineProperty(event, 'clientY', { value: clientY });
  target.dispatchEvent(event);
  return { event, data };
}

function setup() {
  document.body.innerHTML = '';
  const area = document.createElement('ul');
  document.body.append(area);
  const move = vi.fn();
  const ended = vi.fn();
  const today = createTodayDrag(area, { move, ended });
  const items = planned.map((t) => {
    const item = document.createElement('li');
    item.dataset.id = t.id;
    area.append(item);
    today.draggable(item, t, planned);
    return item;
  });
  return { today, items, move, ended };
}

afterEach(() => {
  document.dispatchEvent(new Event('dragend'));
});

describe('Dragging within Today', () => {
  it('carries the task and puts it after the row it is dropped past', () => {
    const t = setup();
    const { data } = drag('dragstart', t.items[0]!);
    expect(data.getData(TASK_DRAG_TYPE)).toBe('id-1');
    expect(t.today.id).toBe('id-1');
    expect(t.items[0]!.classList.contains('dragging')).toBe(true);
    // happy-dom lays nothing out: any pointer is past the middle, so after.
    expect(drag('dragover', t.items[2]!, 1).event.defaultPrevented).toBe(true);
    expect(t.items[2]!.dataset.drop).toBe('after');
    drag('drop', t.items[2]!);
    // Among the other two, after T-3: the end.
    expect(t.move).toHaveBeenCalledWith('id-1', 2, planned);
    expect(t.items[2]!.dataset.drop).toBeUndefined();
    expect(t.today.id).toBeUndefined();
    expect(t.ended).toHaveBeenCalledOnce();
  });

  it('puts it before a row when the pointer is above its middle', () => {
    const t = setup();
    drag('dragstart', t.items[2]!);
    drag('dragover', t.items[0]!, -1);
    expect(t.items[0]!.dataset.drop).toBe('before');
    drag('drop', t.items[0]!);
    expect(t.move).toHaveBeenCalledWith('id-3', 0, planned);
  });

  it('ignores drops on itself and drags from elsewhere', () => {
    const t = setup();
    expect(drag('dragover', t.items[1]!).event.defaultPrevented).toBe(false);
    drag('dragstart', t.items[1]!);
    drag('drop', t.items[1]!);
    expect(t.move).not.toHaveBeenCalled();
  });

  it('lets redraws go on when the document hears the drag end', () => {
    const t = setup();
    drag('dragstart', t.items[1]!);
    t.items[1]!.remove();
    document.dispatchEvent(new Event('dragend'));
    expect(t.today.id).toBeUndefined();
    expect(t.ended).toHaveBeenCalledOnce();
  });
});
