// @vitest-environment happy-dom
import type { AgentRun, HostEvent } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { HostConnectionState } from '../../host-client.ts';
import { createWaitingBadge } from './waiting-badge.ts';

const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b2';
const ASK_1 = '00000000-0000-4000-8000-00000000c001';
const ASK_2 = '00000000-0000-4000-8000-00000000c002';

const CONNECTED = {
  status: 'connected',
  health: {
    status: 'ok',
    protocolVersion: 1,
    hostVersion: '0.0.0',
    startedAt: '2026-12-10T08:00:00.000Z',
  },
} satisfies HostConnectionState;

function makeRun(id: string, second: number, ask?: string): AgentRun {
  return {
    id,
    projectId: null,
    taskId: null,
    folder: '/work',
    title: 'Fix it',
    model: null,
    harness: 'claude',
    connection: 'claude',
    identity: null,
    git: null,
    permissionMode: 'ask',
    where: 'computer',
    cloudUrl: null,
    status: ask ? 'waiting' : 'running',
    sessionId: null,
    error: null,
    costUsd: null,
    pending: ask
      ? [
          {
            requestId: ask,
            tool: 'Bash',
            input: '{}',
            at: '2026-12-10T10:00:00.000Z',
          },
        ]
      : [],
    branch: null,
    review: null,
    pullRequestUrl: null,
    pairedWith: null,
    told: null,
    toldDismissed: null,
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: `2026-12-10T10:00:${String(second).padStart(2, '0')}.000Z`,
    endedAt: null,
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve));

function setup(listed: AgentRun[], shown?: string, seenBefore: string[] = []) {
  document.body.innerHTML = '<button id="open-runs">Agent runs</button>';
  const row = document.querySelector<HTMLElement>('#open-runs')!;
  let hostEvent: (event: HostEvent) => void = () => undefined;
  let seenElsewhere: (seen: {
    runId: string;
    questions: string[];
  }) => void = () => undefined;
  const api = {
    sendRunSeen: vi.fn(),
    onRunSeen: (listener: typeof seenElsewhere) => {
      seenElsewhere = listener;
      return () => undefined;
    },
    getSeenQuestions: () => Promise.resolve(seenBefore),
    call: vi.fn(() => Promise.resolve(listed)),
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
  const changed = (run: AgentRun) =>
    hostEvent({ type: 'event', event: 'runs.changed', data: { run } });
  const count = () => {
    const element = row.querySelector<HTMLElement>('.nav-badge')!;
    return element.hidden ? 0 : Number(element.textContent);
  };
  return {
    row,
    badge,
    changed,
    count,
    state,
    api,
    seenElsewhere: (runId: string, questions: string[]) =>
      seenElsewhere({ runId, questions }),
  };
}

describe('waiting badge', () => {
  it('counts the runs waiting for the user once the host is there', async () => {
    const { row, count, api } = setup([
      makeRun(A, 1, ASK_1),
      makeRun(B, 1, ASK_2),
    ]);
    await settle();
    expect(api.call).toHaveBeenCalledWith('runs.list', {});
    expect(count()).toBe(2);
    expect(row.getAttribute('aria-description')).toBe('2 runs wait for you');
  });

  it('follows runs that start waiting and that are answered', async () => {
    const { row, changed, count } = setup([]);
    await settle();
    expect(count()).toBe(0);
    changed(makeRun(A, 2, ASK_1));
    expect(count()).toBe(1);
    expect(row.getAttribute('aria-description')).toBe('1 run waits for you');
    changed(makeRun(A, 3));
    expect(count()).toBe(0);
    expect(row.hasAttribute('aria-description')).toBe(false);
  });

  it('drops a run the user has opened, and tells the other windows', async () => {
    const { badge, count, api } = setup([makeRun(A, 1, ASK_1)]);
    await settle();
    badge.seen(A);
    expect(count()).toBe(0);
    expect(api.sendRunSeen).toHaveBeenCalledWith({
      runId: A,
      questions: [ASK_1],
    });
  });

  it('drops a run opened in another window, before or after it opened', async () => {
    const { count, seenElsewhere } = setup(
      [makeRun(A, 1, ASK_1), makeRun(B, 1, ASK_2)],
      undefined,
      [ASK_1],
    );
    await settle();
    expect(count()).toBe(1);
    seenElsewhere(B, [ASK_2]);
    expect(count()).toBe(0);
  });

  it('still counts a run shown in a window in the background', async () => {
    const { changed, count } = setup([], A);
    await settle();
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    changed(makeRun(A, 2, ASK_1));
    expect(count()).toBe(1);
    vi.restoreAllMocks();
    window.dispatchEvent(new Event('focus'));
    expect(count()).toBe(0);
  });

  it('never counts a run the user is looking at', async () => {
    const { changed, count } = setup([], A);
    await settle();
    changed(makeRun(A, 2, ASK_1));
    expect(count()).toBe(0);
  });
});
