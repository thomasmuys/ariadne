import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Completion } from '../ai/ai.ts';
import { RpcError } from '../rpc.ts';
import {
  Rewriter,
  type RewriteListener,
  type RewriteRequest,
  type RewriterOptions,
} from './rewriter.ts';

// Contents stand in as plain text here: the Yjs side has its own tests.
const bytes = (text: string) => new TextEncoder().encode(text);
const text = (content: Uint8Array | null) =>
  content && new TextDecoder().decode(content);

/** A model that sends `pieces` one by one, waiting `gapMs` before each. */
function streaming(pieces: string[], gapMs = 0, asked: Completion[] = []) {
  return {
    complete: async (_choice: unknown, completion: Completion) => {
      asked.push(completion);
      for (const piece of pieces) {
        await new Promise((resolve) => setTimeout(resolve, gapMs));
        if (completion.signal?.aborted)
          throw new RpcError('bad_request', 'Stopped.');
        completion.onText?.(piece);
      }
      return pieces.join('');
    },
  };
}

function listening() {
  const progress: string[] = [];
  let finish: (value: { content: string | null; error: string | null }) => void;
  const done = new Promise<{ content: string | null; error: string | null }>(
    (resolve) => (finish = resolve),
  );
  const listener: RewriteListener = {
    progress: (content) => progress.push(text(content) ?? ''),
    done: (content, error) => finish({ content: text(content), error }),
  };
  return { listener, progress, done };
}

const request = (overrides: Partial<RewriteRequest> = {}): RewriteRequest => ({
  id: 'a',
  ask: { action: 'improve' },
  selection: bytes('Teh cat sat.'),
  before: '',
  after: '',
  ai: { provider: 'local', model: 'qwen3:8b' },
  projectId: 'p1',
  ...overrides,
});

function rewriter(ai: RewriterOptions['ai'], maxRunning?: number) {
  return new Rewriter({
    ai,
    toMarkdown: (content) => text(content) ?? '',
    toContent: (markdown) => bytes(`<${markdown}>`),
    progressMs: 30,
    ...(maxRunning ? { maxRunning } : {}),
  });
}

describe('Rewriter', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('streams the suggestion a few times, then sends all of it', async () => {
    const asked: Completion[] = [];
    const rewrites = rewriter(
      streaming(['The ', 'cat ', 'sat', '.'], 10, asked),
    );
    const { listener, progress, done } = listening();
    rewrites.start(request(), {}, listener);
    await vi.runAllTimersAsync();
    expect(await done).toEqual({ content: '<The cat sat.>', error: null });
    // Every 30 ms at most, with all of the text so far each time.
    expect(progress).toEqual(['<The cat sat>']);
    expect(asked[0]?.prompt).toContain('<passage>\nTeh cat sat.\n</passage>');
    expect(asked[0]?.projectId).toBe('p1');
  });

  it('ends with neither text nor error when stopped', async () => {
    const rewrites = rewriter(streaming(['a', 'b', 'c'], 100));
    const { listener, progress, done } = listening();
    const window = {};
    rewrites.start(request(), window, listener);
    await vi.advanceTimersByTimeAsync(140);
    expect(progress).toEqual(['<a>']);
    // Only the window that started it can stop it.
    expect(rewrites.stop('a', {})).toBe(false);
    expect(rewrites.stop('a', window)).toBe(true);
    await vi.runAllTimersAsync();
    expect(await done).toEqual({ content: null, error: null });
    expect(progress).toEqual(['<a>']);
    expect(rewrites.stop('a', window)).toBe(false);
  });

  it('says why the model could not answer, in its own words when it has them', async () => {
    const failing = (error: Error) =>
      rewriter({ complete: () => Promise.reject(error) });
    const first = listening();
    failing(new RpcError('bad_request', 'Claude Code is not signed in.')).start(
      request(),
      {},
      first.listener,
    );
    expect(await first.done).toEqual({
      content: null,
      error: 'Claude Code is not signed in.',
    });
    const second = listening();
    failing(new Error('socket hang up')).start(request(), {}, second.listener);
    expect((await second.done).error).toBe(
      'The assistant could not answer. Try again.',
    );
  });

  it('says so when the model wrote nothing', async () => {
    const { listener, done } = listening();
    rewriter(streaming(['  \n'])).start(request(), {}, listener);
    await vi.runAllTimersAsync();
    expect(await done).toEqual({
      content: null,
      error: 'The assistant wrote nothing. Try again.',
    });
  });

  it('refuses what it cannot rewrite before asking the model', () => {
    const ai = { complete: vi.fn() };
    const rewrites = rewriter(ai);
    const { listener } = listening();
    expect(() =>
      rewrites.start(request({ selection: bytes('  ') }), {}, listener),
    ).toThrow('Select text to rewrite.');
    expect(() =>
      rewrites.start(
        request({ selection: bytes('x'.repeat(20_001)) }),
        {},
        listener,
      ),
    ).toThrow(
      'Select less text: the assistant rewrites up to 20,000 characters at once.',
    );
    expect(ai.complete).not.toHaveBeenCalled();
  });

  it('runs a few at once, each id once', async () => {
    const rewrites = rewriter(streaming(['x'], 100), 2);
    const { listener } = listening();
    rewrites.start(request({ id: 'a' }), {}, listener);
    expect(() => rewrites.start(request({ id: 'a' }), {}, listener)).toThrow(
      'That rewrite is already running.',
    );
    rewrites.start(request({ id: 'b' }), {}, listener);
    expect(() => rewrites.start(request({ id: 'c' }), {}, listener)).toThrow(
      'Too many rewrites at once. Wait for one to finish.',
    );
    await vi.runAllTimersAsync();
    rewrites.start(request({ id: 'c' }), {}, listener);
    await vi.runAllTimersAsync();
  });

  it("frees a stopped rewrite's place at once", () => {
    const rewrites = rewriter(streaming(['x'], 100), 1);
    const { listener } = listening();
    const window = {};
    rewrites.start(request({ id: 'a' }), window, listener);
    rewrites.stop('a', window);
    expect(() =>
      rewrites.start(request({ id: 'b' }), window, listener),
    ).not.toThrow();
  });

  it('stops what a client started when it leaves, and nothing else', async () => {
    const rewrites = rewriter(streaming(['a', 'b'], 100));
    const window = {};
    const mine = listening();
    const theirs = listening();
    rewrites.start(request({ id: 'a' }), window, mine.listener);
    rewrites.start(request({ id: 'b' }), {}, theirs.listener);
    rewrites.drop(window);
    await vi.runAllTimersAsync();
    expect(await mine.done).toEqual({ content: null, error: null });
    expect(await theirs.done).toEqual({ content: '<ab>', error: null });
  });

  it('passes the earlier suggestion along for a follow-up', async () => {
    const asked: Completion[] = [];
    const { listener, done } = listening();
    rewriter(streaming(['Warm.'], 0, asked)).start(
      request({
        ask: { action: 'custom', instruction: 'Warmer' },
        draft: bytes('Cold.'),
      }),
      {},
      listener,
    );
    await vi.runAllTimersAsync();
    await done;
    expect(asked[0]?.prompt).toContain('<suggestion>\nCold.\n</suggestion>');
  });
});
