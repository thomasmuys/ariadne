/**
 * How the in-suite speed tests time code (docs/engineering.md, Speed).
 *
 * One timed call fails on a busy CI machine whenever the scheduler stops the
 * worker for a moment, whatever the code does. So a speed test calls the code
 * once to warm up (caches, the JIT, lazy indexes), then `times` more, and
 * checks the median: one or two hiccups move it little, but code that got
 * slower is slower on every call, so the median still shows it.
 *
 * Absolute budgets for the app as a whole live in the host speed check
 * (`pnpm check:slow`), not here.
 */

/** The median time of `times` calls to `run` after one warm-up call, in ms. */
export function typicalMs(run: () => unknown, times = 5): number {
  if (!Number.isInteger(times) || times < 1)
    throw new RangeError(`times must be a whole number from 1: ${times}`);
  run();
  const samples: number[] = [];
  for (let at = 0; at < times; at += 1) {
    const started = performance.now();
    run();
    samples.push(performance.now() - started);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(times / 2)] ?? 0;
}
