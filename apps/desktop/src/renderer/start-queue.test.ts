import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HostApi } from '../host-channels.ts';
import { createStartQueue, START_WAIT_MS } from './start-queue.ts';

/** A stand-in for the bridge's `call` that records what went out. */
function fakeCall() {
  const sent: string[] = [];
  const call = ((method: string) => {
    sent.push(method);
    return Promise.resolve(method);
  }) as unknown as HostApi['call'];
  return { sent, call: { call } };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.useRealTimers();
});

describe('createStartQueue', () => {
  it('sends the start’s own calls at once and holds the others', async () => {
    const { sent, call } = fakeCall();
    const start = createStartQueue(call);
    void start.api.call('mail.list');
    void start.api.call('pages.list');
    void start.api.call('projects.list');
    await settle();
    expect(sent).toEqual(['pages.list', 'projects.list']);
    start.started();
    await settle();
    expect(sent).toEqual(['pages.list', 'projects.list', 'mail.list']);
  });

  it('lets held calls go in the order they were made, with their answers', async () => {
    const { sent, call } = fakeCall();
    const start = createStartQueue(call);
    const answers = [
      start.api.call('runs.list', {}),
      start.api.call('conversations.list'),
      start.later('pages.list'),
    ];
    start.started();
    expect(await Promise.all(answers)).toEqual([
      'runs.list',
      'conversations.list',
      'pages.list',
    ]);
    expect(sent).toEqual(['runs.list', 'conversations.list', 'pages.list']);
  });

  it('holds even the start’s own calls made through `later`', async () => {
    const { sent, call } = fakeCall();
    const start = createStartQueue(call);
    void start.later('pages.list');
    await settle();
    expect(sent).toEqual([]);
    start.started();
    await settle();
    expect(sent).toEqual(['pages.list']);
  });

  it('sends every call at once after the start', async () => {
    const { sent, call } = fakeCall();
    const start = createStartQueue(call);
    start.started();
    start.started();
    void start.api.call('mail.list');
    void start.later('tasks.list');
    await settle();
    expect(sent).toEqual(['mail.list', 'tasks.list']);
  });

  it('stops holding calls when the start never comes, and says so', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { sent, call } = fakeCall();
    const start = createStartQueue(call);
    void start.api.call('mail.list');
    await vi.advanceTimersByTimeAsync(START_WAIT_MS - 1);
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toEqual(['mail.list']);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\[start\] 1 /));
    warn.mockRestore();
  });

  it('lets the held calls go when the tree is drawn', async () => {
    const { sent, call } = fakeCall();
    const start = createStartQueue(call);
    const drawn = vi.fn();
    const onPagesChanged = start.openOn(drawn);
    void start.api.call('tasks.list');
    await settle();
    expect(sent).toEqual([]);
    onPagesChanged();
    onPagesChanged();
    await settle();
    expect(sent).toEqual(['tasks.list']);
    expect(drawn).toHaveBeenCalledTimes(2);
  });

  it('keeps the rest of the bridge as it is', () => {
    const onHostEvent = () => () => undefined;
    const { call } = fakeCall();
    const start = createStartQueue({ ...call, onHostEvent });
    expect(start.api.onHostEvent).toBe(onHostEvent);
  });

  it('passes a failed call’s error on', async () => {
    const call = (() =>
      Promise.reject(new Error('Not connected'))) as unknown as HostApi['call'];
    const start = createStartQueue({ call });
    const held = start.api.call('mail.list');
    start.started();
    await expect(held).rejects.toThrow('Not connected');
  });
});
