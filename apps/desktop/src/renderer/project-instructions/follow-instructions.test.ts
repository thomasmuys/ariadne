import type { HostEvent, ProjectInstructions } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { followInstructions } from './follow-instructions.ts';

const GAME = '00000000-0000-4000-a000-000000000001';
const PAGE = '00000000-0000-4000-a000-000000000002';

const told = (chars: number): ProjectInstructions => ({
  projectId: GAME,
  pageId: PAGE,
  chars,
  level: 'ok',
  followed: chars > 0,
  fileOnly: false,
  digest: null,
});

function setup() {
  const listeners: ((event: HostEvent) => void)[] = [];
  const answers: ((state: ProjectInstructions) => void)[] = [];
  const call = vi.fn(
    (method: string) =>
      new Promise((resolve) => {
        if (method === 'projects.openInstructions')
          resolve({ id: PAGE, title: 'Instructions' });
        else answers.push(resolve);
      }),
  );
  const follower = followInstructions(
    {
      call,
      onHostEvent: (listener: (event: HostEvent) => void) => {
        listeners.push(listener);
        return () => {};
      },
      onHostState: () => () => {},
      getHostState: () => new Promise(() => {}),
    } as never,
    () => {},
  );
  const event = (state: ProjectInstructions) => {
    for (const listener of listeners)
      listener({ type: 'event', event: 'projects.instructions', data: state });
  };
  return { follower, call, answers, event };
}

describe('following instructions', () => {
  it('takes what the host tells over an answer still on its way', async () => {
    const { follower, answers, event } = setup();
    const heard: number[] = [];
    follower.onChange((state) => heard.push(state.chars));
    const loading = follower.load(GAME);
    event(told(12));
    answers[0]!(told(3));
    await loading;
    expect(follower.get(GAME)?.chars).toBe(12);
    expect(heard).toEqual([12]);
  });

  it('opens the page and knows its project has it at once', async () => {
    const { follower, call, answers } = setup();
    const opening = follower.open(GAME);
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    answers[0]!(told(0));
    expect((await opening).id).toBe(PAGE);
    expect(call.mock.calls.map(([method]) => method)).toEqual([
      'projects.openInstructions',
      'projects.instructions',
    ]);
    expect(follower.get(GAME)?.pageId).toBe(PAGE);
  });
});
