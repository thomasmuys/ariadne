/**
 * How the in-suite speed tests time code (docs/engineering.md, Tests).
 *
 * One timed call fails on a busy CI machine whenever the scheduler stops the
 * worker for a moment, whatever the code does. So a speed test calls the code
 * once to warm up (the JIT, lazy indexes), then `times` more, and checks the
 * median: one or two hiccups move it little, but code that got slower is
 * slower on every call, so the median still shows it. Code that caches its
 * answer would time the cache after the warm-up: build what caches inside
 * `run`.
 *
 * Absolute budgets for the app as a whole live in the host speed check
 * (`pnpm check:slow`), not here.
 */

/** The median time of `times` calls to `run` after one warm-up call, in ms. */
export function typicalMs(run: () => unknown, times = 5): number {
  checkTimes(times);
  if (run() instanceof Promise)
    throw new TypeError(
      'typicalMs times code that ends at once: use typicalMsAsync',
    );
  const samples: number[] = [];
  for (let at = 0; at < times; at += 1) {
    const started = performance.now();
    run();
    samples.push(performance.now() - started);
  }
  return median(samples);
}

/** `typicalMs` for code that ends when its promise settles. */
export async function typicalMsAsync(
  run: () => Promise<unknown>,
  times = 5,
): Promise<number> {
  checkTimes(times);
  await run();
  const samples: number[] = [];
  for (let at = 0; at < times; at += 1) {
    const started = performance.now();
    await run();
    samples.push(performance.now() - started);
  }
  return median(samples);
}

function checkTimes(times: number): void {
  if (!Number.isInteger(times) || times < 1)
    throw new RangeError(`times must be a whole number from 1: ${times}`);
}

/** The middle of `samples`, the higher of the two middles for an even count. */
export function median(samples: readonly number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}
