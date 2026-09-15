import { describe, expect, it, vi } from 'vitest';
import {
  DesktopEvidence,
  finalizeDesktopPhase,
} from '../tooling/desktop-evidence.ts';

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
const rendererState = { fontStatus: 'loading', visibilityState: 'hidden' };
const windowState = { visible: true, focused: false, minimized: false };

function inspector() {
  return {
    renderer: vi.fn((expression: string): Promise<unknown> =>
      Promise.resolve(expression ? rendererState : undefined),
    ),
    evaluate: vi.fn((expression: string): Promise<unknown> =>
      Promise.resolve(
        expression.includes('capturePage')
          ? png.toString('base64')
          : windowState,
      ),
    ),
  };
}

describe('desktop evidence completion', () => {
  it('requires every image and completed functional phase, even with no capture attempt', () => {
    const evidence = new DesktopEvidence(
      ['workspace.png'],
      ['security', 'relaunch'],
    );
    evidence.completePhase('security');
    expect(() => {
      evidence.assertComplete();
    }).toThrow(/Desktop behavior and visual evidence/);
    expect(() => {
      evidence.completePhase('security');
    }).toThrow(/Repeated phase/);
    expect(() => {
      evidence.completePhase('unknown');
    }).toThrow(/Unexpected phase/);
  });

  it('records synchronous context and one capture without waiting for fonts or frames', async () => {
    const evidence = new DesktopEvidence(['workspace.png'], ['security']);
    const desktop = inspector();
    const write = vi
      .fn<(buffer: Buffer) => Promise<void>>()
      .mockResolvedValue(undefined);
    await evidence.capture(desktop, 'workspace.png', write);
    expect(desktop.renderer).toHaveBeenCalledTimes(1);
    expect(desktop.renderer.mock.calls[0]?.[0]).not.toMatch(
      /fonts\.ready|requestAnimationFrame/,
    );
    expect(
      desktop.evaluate.mock.calls.filter(([expression]) =>
        expression.includes('capturePage'),
      ),
    ).toHaveLength(1);
    expect(write).toHaveBeenCalledWith(png);
    expect(evidence.captures).toMatchObject([
      {
        name: 'workspace.png',
        status: 'captured',
        phase: 'complete',
        rendererState,
        windowState,
      },
    ]);
    expect(() => {
      evidence.assertComplete();
    }).toThrow();
    evidence.completePhase('security');
    expect(() => {
      evidence.assertComplete();
    }).not.toThrow();
    await expect(
      evidence.capture(desktop, 'workspace.png', write),
    ).rejects.toThrow(/Repeated image/);
    await expect(evidence.capture(desktop, 'other.png', write)).rejects.toThrow(
      /Unexpected image/,
    );
  });

  it.each(['renderer-state', 'window-state', 'capture', 'write'] as const)(
    'records a %s failure, continues later behavior, and still fails final completion',
    async (phase) => {
      const evidence = new DesktopEvidence(['workspace.png'], ['security']);
      const desktop = inspector();
      const failure = new Error(`Failed ${phase}`);
      if (phase === 'renderer-state')
        desktop.renderer.mockRejectedValue(failure);
      if (phase === 'window-state') desktop.evaluate.mockRejectedValue(failure);
      if (phase === 'capture')
        desktop.evaluate.mockImplementation((expression) => {
          if (expression.includes('capturePage'))
            return Promise.reject(failure);
          return Promise.resolve(windowState);
        });
      await evidence.capture(desktop, 'workspace.png', () => {
        return phase === 'write' ? Promise.reject(failure) : Promise.resolve();
      });
      // Functional work after a failed optional operation still runs, but its
      // success cannot turn missing required visual evidence into a pass.
      evidence.completePhase('security');
      expect(evidence.completedPhases).toEqual(['security']);
      expect(evidence.captures[0]).toMatchObject({
        name: 'workspace.png',
        status: 'failed',
        phase,
      });
      expect(evidence.captures[0]?.error).toContain(`Failed ${phase}`);
      expect(() => {
        evidence.assertComplete();
      }).toThrow();
    },
  );

  it('rejects empty capture output and never claims a file was written', async () => {
    const evidence = new DesktopEvidence(['workspace.png'], []);
    const desktop = inspector();
    desktop.evaluate.mockResolvedValue('');
    const write = vi
      .fn<(buffer: Buffer) => Promise<void>>()
      .mockResolvedValue(undefined);
    await evidence.capture(desktop, 'workspace.png', write);
    expect(write).not.toHaveBeenCalled();
    expect(evidence.captures[0]).toMatchObject({
      status: 'failed',
      phase: 'capture',
    });
    expect(() => {
      evidence.assertComplete();
    }).toThrow();
  });

  it('does not catch or overwrite a required assertion after a failed image', async () => {
    const evidence = new DesktopEvidence(['workspace.png'], ['security']);
    const desktop = inspector();
    desktop.evaluate.mockRejectedValue(new Error('Image diagnostic failed'));
    const assertionFailure = new Error('Required security assertion failed');
    await expect(
      (async () => {
        await evidence.capture(desktop, 'workspace.png', () =>
          Promise.resolve(),
        );
        throw assertionFailure;
      })(),
    ).rejects.toBe(assertionFailure);
    expect(evidence.completedPhases).toEqual([]);
    expect(evidence.captures[0]?.status).toBe('failed');
    expect(() => {
      evidence.assertComplete();
    }).toThrow();
  });

  it('preserves failed readiness and does not attempt an image before frames are ready', async () => {
    const evidence = new DesktopEvidence(['crash-recovered.png'], ['relaunch']);
    const desktop = inspector();
    await evidence.capture(
      desktop,
      'crash-recovered.png',
      () => Promise.resolve(),
      (trace) => {
        trace.status = 'failed';
        trace.deadline = 1500;
        return Promise.reject(new Error('No visible frames'));
      },
    );
    evidence.completePhase('relaunch');
    expect(desktop.evaluate).not.toHaveBeenCalled();
    expect(evidence.captures[0]).toMatchObject({
      status: 'failed',
      phase: 'readiness',
      readiness: { status: 'failed', deadline: 1500 },
    });
    expect(() => {
      evidence.assertComplete();
    }).toThrow();
  });
});

describe('desktop phase finalization', () => {
  it('always finalizes and preserves the original behavior error', async () => {
    const original = new Error('Required heading assertion failed');
    const finalize = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    await expect(
      finalizeDesktopPhase({ error: original }, finalize),
    ).rejects.toBe(original);
    expect(finalize).toHaveBeenCalledTimes(1);
  });

  it('preserves both errors if behavior and evidence finalization fail', async () => {
    const original = new Error('Required security assertion failed');
    const cleanup = new Error('Evidence write failed');
    const result = finalizeDesktopPhase({ error: original }, () =>
      Promise.reject(cleanup),
    );
    await expect(result).rejects.toBeInstanceOf(AggregateError);
    await expect(result).rejects.toMatchObject({
      errors: [original, cleanup],
      cause: cleanup,
    });
  });

  it('fails on finalization alone and resolves only after successful finalization', async () => {
    const cleanup = new Error('Evidence write failed');
    await expect(
      finalizeDesktopPhase(undefined, () => Promise.reject(cleanup)),
    ).rejects.toBe(cleanup);
    await expect(
      finalizeDesktopPhase(undefined, () => Promise.resolve()),
    ).resolves.toBeUndefined();
  });
});
