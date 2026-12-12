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

  it('holds notices back while paused and shows the latest of each on release', () => {
    const { windows: app } = windows();
    let paused = true;
    const notices = new ShownNotices(app, () => paused);
    const before = made.length;
    const target = { channel: 'ariadne:open-run', id: 'r1' };
    notices.show('r1', { title: 'An agent run needs you', body: 'A' }, target);
    notices.show('r1', { title: 'An agent run finished', body: 'A' }, target);
    notices.show('r2', { title: 'An agent run needs you', body: 'B' }, target);
    notices.show(
      'meeting:m',
      {
        title: 'Stand-up',
        body: 'Starts in 5 minutes',
        staleAt: '2026-12-10T09:00:00Z',
      },
      { channel: 'ariadne:open-event', id: 'm' },
    );
    notices.forgetHeld('r2');
    expect(made.length).toBe(before);
    paused = false;
    notices.release(new Date('2026-12-10T10:00:00Z'));
    expect(made.slice(before).map((n) => n.options.title)).toEqual([
      'An agent run finished',
    ]);
    notices.release();
    expect(made.length).toBe(before + 1);
  });

  it('drops a held notice once it is closed', () => {
    const { windows: app } = windows();
    let paused = true;
    const notices = new ShownNotices(app, () => paused);
    const before = made.length;
    notices.show(
      'r1',
      { title: 'An agent run needs you', body: 'A' },
      { channel: 'ariadne:open-run', id: 'r1' },
    );
    notices.close('r1');
    paused = false;
    notices.release();
    expect(made.length).toBe(before);
  });
});
