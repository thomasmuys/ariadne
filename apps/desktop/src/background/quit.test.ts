import { describe, expect, it, vi } from 'vitest';
import type { QuitQuestion } from './rules.ts';
import { createQuit } from './quit.ts';

function setUp(runs: string[], answer: boolean) {
  const ask = vi.fn<(question: QuitQuestion) => Promise<boolean>>(() =>
    Promise.resolve(answer),
  );
  const quit = vi.fn();
  const run = createQuit({
    workingRuns: () => Promise.resolve(runs),
    ask,
    quit,
    inTray: () => true,
  });
  return { run, ask, quit };
}

describe('createQuit', () => {
  it('quits at once when no run is working', async () => {
    const { run, ask, quit } = setUp([], false);
    await run();
    expect(ask).not.toHaveBeenCalled();
    expect(quit).toHaveBeenCalledOnce();
  });

  it('asks first while runs work, and stays when told to', async () => {
    const { run, ask, quit } = setUp(['Fix the backup test'], false);
    await run();
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'An agent run is still working' }),
    );
    expect(quit).not.toHaveBeenCalled();
  });

  it('quits after Quit anyway', async () => {
    const { run, quit } = setUp(['Fix the backup test'], true);
    await run();
    expect(quit).toHaveBeenCalledOnce();
  });

  it('asks once when Quit is chosen again while the question shows', async () => {
    const { run, ask, quit } = setUp(['A'], false);
    let answer: (quitAnyway: boolean) => void = () => undefined;
    ask.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    );
    const first = run();
    await vi.waitFor(() => {
      expect(ask).toHaveBeenCalledOnce();
    });
    await run();
    answer(true);
    await first;
    expect(ask).toHaveBeenCalledOnce();
    expect(quit).toHaveBeenCalledOnce();
  });
});
