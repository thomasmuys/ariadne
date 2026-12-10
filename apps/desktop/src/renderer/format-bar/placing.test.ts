import { describe, expect, it } from 'vitest';
import { placeBar } from './placing.ts';

const base = {
  size: { width: 300, height: 40 },
  window: { width: 1000, height: 800 },
  gap: 6,
};

describe('placeBar', () => {
  it('goes above the selection, from where it starts', () => {
    expect(
      placeBar({
        ...base,
        start: { left: 200, top: 300, bottom: 320 },
        end: { left: 260, top: 300, bottom: 320 },
      }),
    ).toEqual({ left: 200, top: 254 });
  });

  it('goes below the selection when there is no room above', () => {
    expect(
      placeBar({
        ...base,
        start: { left: 200, top: 20, bottom: 40 },
        end: { left: 100, top: 60, bottom: 80 },
      }),
    ).toEqual({ left: 200, top: 86 });
  });

  it('stays inside the window', () => {
    expect(
      placeBar({
        ...base,
        start: { left: 900, top: 300, bottom: 320 },
        end: { left: 950, top: 300, bottom: 320 },
      }),
    ).toEqual({ left: 694, top: 254 });
  });

  it('has no place once the selection is out of view', () => {
    expect(
      placeBar({
        ...base,
        start: { left: 0, top: -90, bottom: -70 },
        end: { left: 0, top: -40, bottom: -20 },
      }),
    ).toBeUndefined();
  });
});
