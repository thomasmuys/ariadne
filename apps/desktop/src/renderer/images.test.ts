import { describe, expect, it } from 'vitest';
import { fitWithin } from './images.ts';

describe('fitWithin', () => {
  it('keeps images that already fit', () => {
    expect(fitWithin(800, 600, 2560)).toEqual({ width: 800, height: 600 });
  });

  it('shrinks the longer side to the limit and keeps the shape', () => {
    expect(fitWithin(6000, 4000, 2560)).toEqual({ width: 2560, height: 1707 });
    expect(fitWithin(1000, 8000, 2560)).toEqual({ width: 320, height: 2560 });
  });

  it('never goes below one pixel', () => {
    expect(fitWithin(100000, 1, 2560)).toEqual({ width: 2560, height: 1 });
  });
});
