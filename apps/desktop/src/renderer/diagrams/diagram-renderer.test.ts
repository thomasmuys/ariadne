// @vitest-environment happy-dom
import { MAX_DIAGRAM_LENGTH } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderDiagram } from './diagram-renderer.ts';

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('renderDiagram', () => {
  it('refuses a source past the cap without loading Mermaid', async () => {
    const drawing = await renderDiagram('a'.repeat(MAX_DIAGRAM_LENGTH + 1));
    expect(drawing).toEqual({ error: expect.stringContaining('Too long') });
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('says so when its frame never loads, and tries again next time', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const made = vi.spyOn(document, 'createElement');
    const frames = () =>
      made.mock.calls.filter(([name]) => String(name) === 'iframe').length;
    // happy-dom loads no frames, so none ever answers.
    const first = renderDiagram('flowchart LR\nA --> B');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await first).toEqual({
      error: expect.stringContaining('could not load'),
    });
    expect(document.querySelector('iframe')).toBeNull();
    const again = renderDiagram('flowchart LR\nA --> B');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await again).toEqual({
      error: expect.stringContaining('could not load'),
    });
    expect(frames()).toBe(2);
  });
});
