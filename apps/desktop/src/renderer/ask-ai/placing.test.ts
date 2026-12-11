import { describe, expect, it } from 'vitest';
import { placePanel } from './placing.ts';

const base = {
  column: { left: 300, width: 600 },
  size: { width: 500, height: 200 },
  window: { width: 1280, height: 820 },
  gap: 8,
};

describe('placePanel', () => {
  it('goes under the text, lined up with the column', () => {
    expect(
      placePanel({
        ...base,
        start: { top: 100, bottom: 120 },
        end: { top: 140, bottom: 160 },
      }),
    ).toEqual({ left: 300, top: 168 });
  });

  it('goes above when there is no room below', () => {
    expect(
      placePanel({
        ...base,
        start: { top: 600, bottom: 620 },
        end: { top: 700, bottom: 720 },
      }),
    ).toEqual({ left: 300, top: 392 });
  });

  it('stays in the window when there is room nowhere, or the column runs off', () => {
    expect(
      placePanel({
        ...base,
        column: { left: 1000, width: 600 },
        start: { top: 50, bottom: 70 },
        end: { top: 760, bottom: 780 },
      }),
    ).toEqual({ left: 772, top: 612 });
  });
});
