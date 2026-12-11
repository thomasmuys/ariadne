// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { sized } from './svg-size.ts';

describe('sized', () => {
  it('gives the SVG its own size from its view box, with its title', () => {
    const drawn = sized(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100%" style="max-width: 360px;" viewBox="4 4 359.5 406"><title>Combat</title><g/></svg>',
    )!;
    expect(drawn.title).toBe('Combat');
    const root = new DOMParser().parseFromString(
      drawn.svg,
      'image/svg+xml',
    ).documentElement;
    expect(root.getAttribute('width')).toBe('360');
    expect(root.getAttribute('height')).toBe('406');
    expect(root.hasAttribute('style')).toBe(false);
  });

  it('leaves an SVG without a view box as it is, and refuses anything else', () => {
    const drawn = sized(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10"/>',
    )!;
    expect(drawn.svg).toContain('width="10"');
    expect(drawn.title).toBeUndefined();
    expect(
      sized('<html xmlns="http://www.w3.org/1999/xhtml"/>'),
    ).toBeUndefined();
  });
});
