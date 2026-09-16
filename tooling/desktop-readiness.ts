import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import type { DesktopInspector } from './desktop-inspector.ts';
import { finalizeDesktopPhase } from './desktop-evidence.ts';

interface RecoveryFrameState {
  at: number;
  pid: number;
  window: unknown;
  renderer: {
    pid: number;
    heading: string;
    visibility: string;
    frames: number[];
    transitions: unknown[];
  };
}

function frameState(value: unknown): RecoveryFrameState {
  assert.ok(value && typeof value === 'object');
  assert.ok('at' in value && typeof value.at === 'number');
  assert.ok('pid' in value && typeof value.pid === 'number');
  assert.ok(
    'renderer' in value && value.renderer && typeof value.renderer === 'object',
  );
  const renderer = value.renderer;
  assert.ok('pid' in renderer && typeof renderer.pid === 'number');
  assert.ok('heading' in renderer && typeof renderer.heading === 'string');
  assert.ok(
    'visibility' in renderer && typeof renderer.visibility === 'string',
  );
  assert.ok(
    'frames' in renderer &&
      Array.isArray(renderer.frames) &&
      renderer.frames.every((frame: unknown) => typeof frame === 'number'),
  );
  assert.ok('transitions' in renderer && Array.isArray(renderer.transitions));
  return value as RecoveryFrameState;
}

/** Observes natural presentation only; never changes window visibility/focus. */
export async function waitForRecoveredFrames(
  inspector: Pick<DesktopInspector, 'renderer' | 'evaluate'>,
  pid: number,
  deadline: number,
  observations: Record<string, unknown>,
): Promise<void> {
  const samples: RecoveryFrameState[] = [];
  observations.deadline = deadline;
  observations.expectedPid = pid;
  observations.startedAt = Date.now();
  observations.samples = samples;
  observations.status = 'incomplete';
  let failure: { error: unknown } | undefined;
  const remaining = (): number => {
    const duration = deadline - Date.now();
    assert.ok(
      duration > 0,
      'Recovered renderer did not present two visible frames within the recovery deadline' +
        (samples.at(-1)?.renderer.visibility === 'hidden'
          ? '. The document remained hidden; check whether the test window is occluded. Native visibility or focus does not prove painting.'
          : ''),
    );
    return Math.min(duration, 20_000);
  };
  try {
    // Install markers synchronously. executeJavaScript never awaits RAF work.
    await inspector.renderer(
      `(() => {
      const probe = {pid:${String(pid)},startedAt:Date.now(),frames:[],transitions:[],cleanedAt:null};
      let frame = 0;
      let finished = false;
      const cleanup = () => { if (finished) return; finished = true; cancelAnimationFrame(frame); document.removeEventListener('visibilitychange', changed); clearTimeout(timer); probe.cleanedAt = Date.now(); };
      const tick = () => {
        if (finished) return;
        if (document.visibilityState !== 'visible') { probe.frames = []; return; }
        probe.frames.push(Date.now());
        if (probe.frames.length < 2) frame = requestAnimationFrame(tick);
      };
      const changed = () => {
        probe.transitions.push({at:Date.now(),visibility:document.visibilityState});
        cancelAnimationFrame(frame); probe.frames = [];
        if (!finished && document.visibilityState === 'visible') frame = requestAnimationFrame(tick);
      };
      const timer = setTimeout(cleanup, Math.max(0, ${String(deadline)} - Date.now()));
      probe.cleanup = cleanup;
      globalThis.__smokeRecoveryFrameProbe = probe;
      document.addEventListener('visibilitychange', changed);
      changed();
    })()`,
      remaining(),
    );
    for (;;) {
      const state = frameState(
        await inspector.evaluate(
          `(async () => ({
        at:Date.now(),pid:globalThis.__smokeWindow.webContents.getOSProcessId(),
        window:{visible:globalThis.__smokeWindow.isVisible(),focused:globalThis.__smokeWindow.isFocused(),minimized:globalThis.__smokeWindow.isMinimized(),crashed:globalThis.__smokeWindow.webContents.isCrashed(),loading:globalThis.__smokeWindow.webContents.isLoading()},
        renderer:await globalThis.__smokeWindow.webContents.executeJavaScript('(() => { const probe = globalThis.__smokeRecoveryFrameProbe; return {pid:probe?.pid,startedAt:probe?.startedAt,cleanedAt:probe?.cleanedAt,heading:document.querySelector("h1")?.textContent,visibility:document.visibilityState,frames:probe?.frames,transitions:probe?.transitions}; })()', true)
      }))()`,
          remaining(),
        ),
      );
      samples.push(state);
      remaining();
      assert.equal(
        state.pid,
        pid,
        'Recovered renderer PID changed during frame readiness',
      );
      assert.equal(
        state.renderer.pid,
        pid,
        'Frame markers belong to another renderer',
      );
      assert.equal(
        state.renderer.heading,
        'Workspace',
        'Recovered heading changed during frame readiness',
      );
      if (
        state.renderer.visibility === 'visible' &&
        state.renderer.frames.length === 2
      ) {
        const [first, second] = state.renderer.frames;
        assert.ok(
          first !== undefined &&
            second !== undefined &&
            first <= second &&
            second <= deadline,
          'Frame timestamps must precede the unchanged deadline',
        );
        observations.status = 'ready';
        break;
      }
      await delay(Math.min(50, remaining()));
    }
  } catch (error) {
    failure = { error };
    observations.status = 'failed';
  }
  observations.finishedAt = Date.now();
  await finalizeDesktopPhase(failure, async () => {
    // Cleanup is itself bounded by the remaining absolute interval. The
    // renderer also schedules cleanup at that deadline if polling times out.
    if (deadline > Date.now()) {
      await inspector.renderer(
        'globalThis.__smokeRecoveryFrameProbe?.cleanup(); undefined',
        remaining(),
      );
    }
  });
}
