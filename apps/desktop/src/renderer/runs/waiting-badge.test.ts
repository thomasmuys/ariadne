// @vitest-environment happy-dom
import type { HostEvent } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { HostConnectionState } from '../../host-client.ts';
import { createWaitingBadge } from './waiting-badge.ts';

const A = '00000000-0000-4000-8000-0000000000a1';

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

function setup(counted: number, shown?: string) {
  document.body.innerHTML = '<button id="open-runs">Agent runs</button>';
  const row = document.querySelector<HTMLElement>('#open-runs')!;
  let hostEvent: (event: HostEvent) => void = () => undefined;
  let answer = Promise.resolve<unknown>({ count: counted });
  const api = {
    sendRunSeen: vi.fn(),
    call: vi.fn((method: string) =>
      method === 'needsYou.count' ? answer : Promise.resolve({ changed: 1 }),
    ),
    getHostState: () => Promise.resolve(CONNECTED),
    onHostState: () => () => undefined,
    onHostEvent: (listener: (event: HostEvent) => void) => {
      hostEvent = listener;
      return () => undefined;
    },
  };
  const state = { shown };
  const badge = createWaitingBadge({
    row,
    api: api as never,
    shownRun: () => state.shown,
  });
  const changed = (count: number) =>
    hostEvent({
      type: 'event',
      event: 'needsYou.changed',
      data: { count, byProject: {} },
    });
  const count = () => {
    const element = row.querySelector<HTMLElement>('.nav-badge')!;
    return element.hidden ? 0 : Number(element.textContent);
  };
  const markedRead = () =>
    api.call.mock.calls.filter(([method]) => method === 'needsYou.markRead');
  return {
    row,
    badge,
    changed,
    count,
    api,
    markedRead,
    holdAnswer: (next: Promise<unknown>) => {
      answer = next;
    },
  };
}

describe('waiting badge', () => {
  it('shows the host’s Needs you count once the host is there', async () => {
    const { row, count, api } = setup(2);
    await settle();
    expect(api.call).toHaveBeenCalledWith('needsYou.count');
    expect(count()).toBe(2);
    expect(row.getAttribute('aria-description')).toBe('2 things need you');
  });

  it('follows the count every window hears', async () => {
    const { row, changed, count } = setup(0);
    await settle();
    expect(count()).toBe(0);
    changed(1);
    expect(count()).toBe(1);
    expect(row.getAttribute('aria-description')).toBe('1 thing needs you');
    changed(0);
    expect(count()).toBe(0);
    expect(row.hasAttribute('aria-description')).toBe(false);
  });

  it('keeps a pushed count over an older answer', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const { changed, count, holdAnswer } = setup(0);
    holdAnswer(new Promise((resolve) => (answer = resolve)));
    await settle();
    changed(3);
    answer({ count: 5 });
    await settle();
    expect(count()).toBe(3);
  });

  it('marks what a run asks read when the user opens it, once, and closes its notification', async () => {
    const { badge, api, markedRead, count } = setup(1);
    await settle();
    badge.seen(A);
    badge.seen(A);
    expect(markedRead()).toEqual([['needsYou.markRead', { runId: A }]]);
    expect(api.sendRunSeen).toHaveBeenCalledWith({ runId: A });
    // Read is not answered: the count stays.
    expect(count()).toBe(1);
  });

  it('reads what newly waits in the run on screen, but not in a window in the background', async () => {
    const { changed, markedRead } = setup(0, A);
    await settle();
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    changed(1);
    expect(markedRead()).toEqual([]);
    vi.restoreAllMocks();
    window.dispatchEvent(new Event('focus'));
    expect(markedRead()).toEqual([['needsYou.markRead', { runId: A }]]);
    changed(2);
    expect(markedRead()).toHaveLength(2);
  });
});
