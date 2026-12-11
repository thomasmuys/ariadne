import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

const made: FakeNotification[] = [];

class FakeNotification extends EventEmitter {
  readonly options: Record<string, unknown>;
  shown = false;
  constructor(options: Record<string, unknown>) {
    super();
    this.options = options;
    made.push(this);
  }
  show() {
    this.shown = true;
  }
  close() {}
}

vi.mock('electron', () => ({ Notification: FakeNotification }));

const { ShownNotices } = await import('./shown.ts');

function windows() {
  const send = vi.fn();
  const open = {
    isMinimized: () => false,
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
    webContents: { send },
  };
  return { send, windows: { focusedOrFirst: () => open } as never };
}

describe('ShownNotices', () => {
  it('puts a button on the notification and runs it when pressed', () => {
    const { send, windows: app } = windows();
    const run = vi.fn();
    new ShownNotices(app).show(
      'meeting:a',
      { title: 'Design review', body: 'Starts in 5 minutes' },
      { channel: 'ariadne:open-event', id: 'a' },
      { text: 'Join', run },
    );
    const shown = made.at(-1)!;
    expect(shown.shown).toBe(true);
    expect(shown.options.actions).toEqual([{ type: 'button', text: 'Join' }]);
    shown.emit('action', {}, 0);
    expect(run).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    shown.emit('click');
    expect(send).toHaveBeenCalledWith('ariadne:open-event', 'a');
  });

  it('shows no button without an action', () => {
    const { windows: app } = windows();
    new ShownNotices(app).show(
      'reminder:t',
      { title: 'Task reminder', body: 'T-1 Call' },
      { channel: 'ariadne:open-task', id: 't' },
    );
    expect(made.at(-1)!.options.actions).toBeUndefined();
  });
});
