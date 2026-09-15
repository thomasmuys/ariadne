import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import type { DesktopInspector } from './desktop-inspector.ts';

interface CaptureObservation {
  name: string;
  status: 'incomplete' | 'captured' | 'failed';
  phase:
    | 'readiness'
    | 'renderer-state'
    | 'window-state'
    | 'settle'
    | 'capture'
    | 'write'
    | 'complete';
  rendererState?: unknown;
  windowState?: unknown;
  error?: string;
  startedAt: number;
  finishedAt?: number;
  readiness?: Record<string, unknown>;
}

/** Cleanup cannot turn a behavior failure into success or replace its cause. */
export async function finalizeDesktopPhase(
  failure: { error: unknown } | undefined,
  finalize: () => Promise<void>,
): Promise<void> {
  try {
    await finalize();
  } catch (error) {
    if (failure) {
      throw new AggregateError(
        [failure.error, error],
        'Desktop assertion and evidence finalization both failed',
        { cause: error },
      );
    }
    throw error;
  }
  if (failure) throw failure.error;
}

/** Visual failures remain failures, but must not skip later functional checks. */
export class DesktopEvidence {
  readonly captures: CaptureObservation[] = [];
  readonly completedPhases: string[] = [];
  readonly requiredImages: readonly string[];
  readonly requiredPhases: readonly string[];

  constructor(
    requiredImages: readonly string[],
    requiredPhases: readonly string[],
  ) {
    assert.equal(new Set(requiredImages).size, requiredImages.length);
    assert.equal(new Set(requiredPhases).size, requiredPhases.length);
    this.requiredImages = requiredImages;
    this.requiredPhases = requiredPhases;
  }

  completePhase(name: string): void {
    assert.ok(this.requiredPhases.includes(name), `Unexpected phase: ${name}`);
    assert.ok(!this.completedPhases.includes(name), `Repeated phase: ${name}`);
    this.completedPhases.push(name);
  }

  async capture(
    inspector: Pick<DesktopInspector, 'renderer' | 'evaluate'>,
    name: string,
    write: (png: Buffer) => Promise<void>,
    prepare?: (observations: Record<string, unknown>) => Promise<void>,
  ): Promise<void> {
    assert.ok(this.requiredImages.includes(name), `Unexpected image: ${name}`);
    assert.ok(
      !this.captures.some((capture) => capture.name === name),
      `Repeated image: ${name}`,
    );
    const observation: CaptureObservation = {
      name,
      status: 'incomplete',
      phase: 'renderer-state',
      startedAt: Date.now(),
    };
    this.captures.push(observation);
    try {
      if (prepare) {
        observation.phase = 'readiness';
        observation.readiness = {};
        await prepare(observation.readiness);
      }
      observation.phase = 'renderer-state';
      // Synchronous observations identify the capture context without waiting
      // on font loading or animation frames in a possibly background window.
      observation.rendererState = await inspector.renderer(
        `({at:Date.now(),readyState:document.readyState,visibilityState:document.visibilityState,hidden:document.hidden,fontStatus:document.fonts.status,heading:document.querySelector('h1')?.textContent})`,
      );
      observation.phase = 'window-state';
      observation.windowState = await inspector.evaluate(
        `({at:Date.now(),pid:globalThis.__smokeWindow.webContents.getOSProcessId(),visible:globalThis.__smokeWindow.isVisible(),focused:globalThis.__smokeWindow.isFocused(),minimized:globalThis.__smokeWindow.isMinimized(),destroyed:globalThis.__smokeWindow.isDestroyed(),rendererCrashed:globalThis.__smokeWindow.webContents.isCrashed(),loading:globalThis.__smokeWindow.webContents.isLoading()})`,
      );
      observation.phase = 'settle';
      await delay(100);
      observation.phase = 'capture';
      // Exactly one capture, bounded by the inspector's existing timeout.
      const encoded = await inspector.evaluate(
        'globalThis.__smokeWindow.webContents.capturePage().then(image => image.toPNG().toString("base64"))',
      );
      assert.equal(typeof encoded, 'string');
      const png = Buffer.from(String(encoded), 'base64');
      assert.deepEqual(
        png.subarray(0, 8),
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        'Capture must contain a PNG',
      );
      observation.phase = 'write';
      await write(png);
      observation.phase = 'complete';
      observation.status = 'captured';
    } catch (error) {
      observation.status = 'failed';
      observation.error =
        error instanceof Error ? (error.stack ?? error.message) : String(error);
    } finally {
      observation.finishedAt = Date.now();
    }
  }

  assertComplete(): void {
    const missingPhases = this.requiredPhases.filter(
      (name) => !this.completedPhases.includes(name),
    );
    const missingImages = this.requiredImages.filter(
      (name) =>
        !this.captures.some(
          (capture) => capture.name === name && capture.status === 'captured',
        ),
    );
    assert.deepEqual(
      { missingPhases, missingImages },
      { missingPhases: [], missingImages: [] },
      'Desktop behavior and visual evidence must both be complete',
    );
  }
}
