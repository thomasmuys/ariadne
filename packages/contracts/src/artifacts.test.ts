import { describe, expect, it } from 'vitest';
import { artifactIdFromUrl, artifactUrl } from './artifacts.ts';

const ID = '3f0c5a52-8d0e-4c41-9d55-2b1b0c7d9e10';

describe('artifact URLs', () => {
  it('reads the id back from the URL a frame loads, revision or not', () => {
    expect(artifactUrl(ID)).toBe(`ariadne-artifact://artifact/${ID}`);
    const url = artifactUrl(ID, '2026-12-10T09:00:00.000Z');
    expect(url).toBe(
      `ariadne-artifact://artifact/${ID}?r=2026-12-10T09%3A00%3A00.000Z`,
    );
    expect(artifactIdFromUrl(url)).toBe(ID);
  });

  it('reads no id from anything else', () => {
    expect(artifactIdFromUrl(`ariadne-file://files/${ID}`)).toBeUndefined();
    expect(
      artifactIdFromUrl('ariadne-artifact://artifact/../x'),
    ).toBeUndefined();
    expect(artifactIdFromUrl(`https://artifact/${ID}`)).toBeUndefined();
  });
});
