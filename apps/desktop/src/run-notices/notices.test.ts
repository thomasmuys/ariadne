import type { AgentRun } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { RunNotices } from './notices.ts';

const RUN = '00000000-0000-4000-8000-0000000000a1';
const OTHER = '00000000-0000-4000-8000-0000000000b2';
const FIRST_ASK = '00000000-0000-4000-8000-00000000c001';
const SECOND_ASK = '00000000-0000-4000-8000-00000000c002';

function makeRun(second: number, fields: Partial<AgentRun> = {}): AgentRun {
  return {
    id: RUN,
    projectId: null,
    taskId: null,
    folder: '/work',
    title: 'Fix the login form',
    model: null,
    harness: 'claude',
    connection: 'claude',
    identity: null,
    git: null,
    permissionMode: 'ask',
    where: 'computer',
    cloudUrl: null,
    status: 'running',
    sessionId: null,
    error: null,
    costUsd: null,
    pending: [],
    branch: null,
    review: null,
    pullRequestUrl: null,
    pairedWith: null,
    told: null,
    toldDismissed: null,
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: `2026-12-10T10:00:${String(second).padStart(2, '0')}.000Z`,
    endedAt: null,
    ...fields,
  };
}

function ask(requestId: string, tool = 'Bash') {
  return { requestId, tool, input: '{}', at: '2026-12-10T10:00:00.000Z' };
}

function seeded(...runs: AgentRun[]): RunNotices {
  const notices = new RunNotices();
  notices.seed(runs);
  return notices;
}

describe('RunNotices', () => {
  it('tells when a run starts waiting, with the tool it wants', () => {
    const notices = seeded(makeRun(1));
    expect(
      notices.next(
        makeRun(2, { status: 'waiting', pending: [ask(FIRST_ASK)] }),
      ),
    ).toEqual({
      runId: RUN,
      title: 'An agent run needs you',
      body: 'Fix the login form: wants to use Bash',
    });
  });

  it('tells when a run finishes or fails', () => {
    const notices = seeded(makeRun(1));
    expect(
      notices.next(
        makeRun(2, { status: 'done', endedAt: '2026-12-10T10:00:02.000Z' }),
      ),
    ).toEqual({
      runId: RUN,
      title: 'An agent run finished',
      body: 'Fix the login form',
    });
    expect(
      notices.next(
        makeRun(3, { id: OTHER, status: 'failed', error: 'Not signed in.' }),
      ),
    ).toEqual({
      runId: OTHER,
      title: 'An agent run failed',
      body: 'Fix the login form: Not signed in.',
    });
  });

  it('tells once, not again when the run changes for something else', () => {
    const notices = seeded(makeRun(1));
    const ended = '2026-12-10T10:00:02.000Z';
    expect(
      notices.next(makeRun(2, { status: 'done', endedAt: ended })),
    ).toBeDefined();
    // Accepting its changes reports the run again, still done.
    expect(
      notices.next(
        makeRun(3, { status: 'done', endedAt: ended, review: 'accepted' }),
      ),
    ).toBeUndefined();
  });

  it('tells again when the run asks something new or ends another turn', () => {
    const notices = seeded(makeRun(1));
    const waiting = { status: 'waiting' as const };
    expect(
      notices.next(makeRun(2, { ...waiting, pending: [ask(FIRST_ASK)] })),
    ).toBeDefined();
    expect(
      notices.next(makeRun(3, { ...waiting, pending: [ask(SECOND_ASK)] })),
    ).toBeDefined();
    notices.next(
      makeRun(4, { status: 'done', endedAt: '2026-12-10T10:00:04.000Z' }),
    );
    notices.next(makeRun(5));
    expect(
      notices.next(
        makeRun(6, { status: 'done', endedAt: '2026-12-10T10:00:06.000Z' }),
      ),
    ).toBeDefined();
  });

  it('tells about a second request, not again once the first is answered', () => {
    const notices = seeded(makeRun(1));
    const waiting = { status: 'waiting' as const };
    notices.next(makeRun(2, { ...waiting, pending: [ask(FIRST_ASK)] }));
    expect(
      notices.next(
        makeRun(3, {
          ...waiting,
          pending: [ask(FIRST_ASK), ask(SECOND_ASK, 'Write')],
        }),
      )?.body,
    ).toBe('Fix the login form: wants to use Write');
    expect(
      notices.next(
        makeRun(4, { ...waiting, pending: [ask(SECOND_ASK, 'Write')] }),
      ),
    ).toBeUndefined();
  });

  it('stays quiet about runs that already were so when the app connected', () => {
    const notices = seeded(
      makeRun(1, { status: 'waiting', pending: [ask(FIRST_ASK)] }),
    );
    expect(
      notices.next(
        makeRun(2, { status: 'waiting', pending: [ask(FIRST_ASK)] }),
      ),
    ).toBeUndefined();
  });

  it('stays quiet about unknown runs until the first list arrives', () => {
    const notices = new RunNotices();
    expect(
      notices.next(makeRun(2, { status: 'failed', error: 'Gone.' })),
    ).toBeUndefined();
  });

  it('lets no older copy undo a newer one', () => {
    const notices = seeded();
    const waiting = makeRun(5, {
      status: 'waiting',
      pending: [ask(FIRST_ASK)],
    });
    expect(notices.next(waiting)).toBeDefined();
    // A list asked for before the change answers after it.
    notices.seed([makeRun(1)]);
    expect(notices.next(makeRun(3))).toBeUndefined();
    expect(notices.next(waiting)).toBeUndefined();
  });

  it('says nothing for runs that only start, queue or are stopped', () => {
    const notices = seeded(makeRun(1, { status: 'queued' }));
    expect(notices.next(makeRun(2))).toBeUndefined();
    expect(notices.next(makeRun(3, { status: 'stopped' }))).toBeUndefined();
    expect(notices.next(makeRun(4, { status: 'interrupted' }))).toBeUndefined();
  });

  it('shortens a long error', () => {
    const notices = seeded(makeRun(1));
    const notice = notices.next(
      makeRun(2, { status: 'failed', error: 'x'.repeat(1000) }),
    );
    expect(notice?.body).toHaveLength(200);
    expect(notice?.body.endsWith('…')).toBe(true);
  });
});
