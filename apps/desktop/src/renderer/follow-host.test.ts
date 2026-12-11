import type { HostEvent } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { HostConnectionState } from '../host-client.ts';
import { followHost, retryWhileWanted } from './follow-host.ts';

const CONNECTED = {
  status: 'connected',
  health: {
    status: 'ok',
    protocolVersion: 1,
    hostVersion: '0.0.0',
    startedAt: '2026-12-10T08:00:00.000Z',
  },
} satisfies HostConnectionState;

const settle = () => new Promise((resolve) => setTimeout(resolve));

function setup(first: Promise<HostConnectionState>) {
  let hostEvent: (event: HostEvent) => void = () => undefined;
  let hostState: (state: HostConnectionState) => void = () => undefined;
  const api = {
    getHostState: vi.fn(() => first),
    onHostEvent: (listener: (event: HostEvent) => void) => {
      hostEvent = listener;
      return () => undefined;
    },
    onHostState: (listener: (state: HostConnectionState) => void) => {
      hostState = listener;
      return () => undefined;
    },
  };
  const load = vi.fn();
  const onError = vi.fn();
  return {
    api,
    load,
    onError,
    fire: (event: HostEvent) => hostEvent(event),
    setState: (state: HostConnectionState) => hostState(state),
  };
}

describe('followHost', () => {
  it('loads at once when the host is already connected', async () => {
    const host = setup(Promise.resolve(CONNECTED));
    followHost(host.api, { load: host.load });
    await settle();
    expect(host.load).toHaveBeenCalledTimes(1);
  });

  it('waits for the connection before loading', async () => {
    const host = setup(Promise.resolve({ status: 'connecting' }));
    followHost(host.api, { load: host.load });
    await settle();
    expect(host.load).not.toHaveBeenCalled();

    host.setState(CONNECTED);
    expect(host.load).toHaveBeenCalledTimes(1);
  });

  it('loads again on every reconnect, but not while the host is away', () => {
    const host = setup(new Promise(() => undefined));
    const follower = followHost(host.api, { load: host.load });
    expect(follower.connected()).toBe(false);
    host.setState(CONNECTED);
    expect(follower.connected()).toBe(true);
    host.setState({ status: 'reconnecting', attempt: 1, retryInMs: 500 });
    host.setState({ status: 'stopped' });
    expect(follower.connected()).toBe(false);
    expect(host.load).toHaveBeenCalledTimes(1);

    host.setState(CONNECTED);
    expect(host.load).toHaveBeenCalledTimes(2);
  });

  it('loads once when the connection comes before the first answer', async () => {
    let answer: (state: HostConnectionState) => void = () => undefined;
    const host = setup(new Promise((resolve) => (answer = resolve)));
    followHost(host.api, { load: host.load });
    host.setState(CONNECTED);
    answer(CONNECTED);
    await settle();
    expect(host.load).toHaveBeenCalledTimes(1);
  });

  it('ignores an older answer once a newer state was heard', async () => {
    let answer: (state: HostConnectionState) => void = () => undefined;
    const host = setup(new Promise((resolve) => (answer = resolve)));
    followHost(host.api, { load: host.load });
    host.setState({ status: 'reconnecting', attempt: 1, retryInMs: 500 });
    answer(CONNECTED);
    await settle();
    expect(host.load).not.toHaveBeenCalled();
  });

  it('loads again after the named host events only', async () => {
    const host = setup(Promise.resolve({ status: 'connecting' }));
    followHost(host.api, { load: host.load, events: ['backups.changed'] });
    await settle();
    host.fire({ type: 'event', event: 'projects.changed', data: {} });
    expect(host.load).not.toHaveBeenCalled();

    host.fire({ type: 'event', event: 'backups.changed', data: {} });
    expect(host.load).toHaveBeenCalledTimes(1);
  });

  it('reports a failure to read the connection state', async () => {
    const problem = new Error('main went away');
    const host = setup(Promise.reject(problem));
    followHost(host.api, { load: host.load, onError: host.onError });
    await settle();
    expect(host.onError).toHaveBeenCalledWith(problem);
    expect(host.load).not.toHaveBeenCalled();
  });
});

describe('retryWhileWanted', () => {
  const noWait = () => Promise.resolve();

  it('tries a failed load again until it works', async () => {
    const load = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('projects.list timed out'))
      .mockRejectedValueOnce(new Error('projects.list timed out'))
      .mockResolvedValue(undefined);
    const onError = vi.fn();
    const waits: number[] = [];
    await retryWhileWanted(load, {
      wanted: () => true,
      onError,
      delaysMs: [10, 20, 30],
      wait: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
    });
    expect(load).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([10, 20]);
    expect(onError).not.toHaveBeenCalled();
  });

  it('says why once every try has failed', async () => {
    const error = new Error('pages.list timed out');
    const load = vi.fn<() => Promise<void>>().mockRejectedValue(error);
    const onError = vi.fn();
    await retryWhileWanted(load, {
      wanted: () => true,
      onError,
      delaysMs: [1, 1],
      wait: noWait,
    });
    expect(load).toHaveBeenCalledTimes(3);
    expect(onError).toHaveBeenCalledExactlyOnceWith(error);
  });

  it('stops quietly once the load is no longer wanted', async () => {
    let wanted = true;
    const load = vi.fn<() => Promise<void>>().mockRejectedValue(new Error('x'));
    const onError = vi.fn();
    await retryWhileWanted(load, {
      wanted: () => wanted,
      onError,
      delaysMs: [1, 1, 1],
      wait: () => {
        // The connection drops while it waits: the reconnect loads anew.
        wanted = false;
        return Promise.resolve();
      },
    });
    expect(load).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });
});
