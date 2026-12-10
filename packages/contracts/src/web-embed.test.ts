import { describe, expect, it } from 'vitest';
import {
  webEmbedFromHref,
  webEmbedHeight,
  webEmbedHref,
  webEmbedSite,
  webUrl,
} from './web-embed.ts';

describe('web addresses', () => {
  it('takes http and https links only, normalised', () => {
    expect(webUrl('https://Example.com')).toBe('https://example.com/');
    expect(webUrl('http://localhost:8080/game')).toBe(
      'http://localhost:8080/game',
    );
    expect(webUrl('file:///etc/passwd')).toBeUndefined();
    expect(webUrl('javascript:alert(1)')).toBeUndefined();
    expect(webUrl('ariadne-artifact://artifact/x')).toBeUndefined();
    expect(webUrl('not a link')).toBeUndefined();
    expect(webUrl(42)).toBeUndefined();
    expect(webUrl(`https://a.com/${'x'.repeat(2048)}`)).toBeUndefined();
  });
});

describe('web embed height', () => {
  it('keeps a height within the limits, whole', () => {
    expect(webEmbedHeight(480)).toBe(480);
    expect(webEmbedHeight('720')).toBe(720);
    expect(webEmbedHeight(500.6)).toBe(501);
    expect(webEmbedHeight(10)).toBe(160);
    expect(webEmbedHeight(99_999)).toBe(1600);
  });

  it('starts junk at the default', () => {
    expect(webEmbedHeight(undefined)).toBe(480);
    expect(webEmbedHeight('tall')).toBe(480);
    expect(webEmbedHeight(Number.NaN)).toBe(480);
  });
});

describe('web embed links', () => {
  it('writes the address escaped, parentheses included', () => {
    expect(
      webEmbedHref({
        url: 'https://en.wikipedia.org/wiki/Go_(game)',
        height: 720,
      }),
    ).toBe(
      'ariadne:web?height=720&url=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FGo_%28game%29',
    );
  });

  it('reads back what it writes', () => {
    const embed = {
      url: 'https://thomas.itch.io/game?a=1&b=2#top',
      height: 960,
    };
    expect(webEmbedFromHref(webEmbedHref(embed))).toEqual(embed);
  });

  it('takes the parameters in any order, the height optional', () => {
    expect(
      webEmbedFromHref('ariadne:web?url=https%3A%2F%2Fexample.com&height=320'),
    ).toEqual({ url: 'https://example.com/', height: 320 });
    expect(webEmbedFromHref('ariadne:web?url=https://example.com/')).toEqual({
      url: 'https://example.com/',
      height: 480,
    });
  });

  it('leaves anything else a plain link', () => {
    for (const href of [
      'ariadne:web',
      'ariadne:web?height=480',
      'ariadne:web?url=file%3A%2F%2F%2Fetc%2Fpasswd',
      'ariadne:web?url=https%3A%2F%2Fa.com&height=tall',
      'ariadne:web?url=https%3A%2F%2Fa.com&height=-5',
      'ariadne:web?url=https%3A%2F%2Fa.com&url=https%3A%2F%2Fb.com',
      'ariadne:web?url=https%3A%2F%2Fa.com&title=x',
      'ariadne:webby?url=https%3A%2F%2Fa.com',
      'https://example.com',
    ]) {
      expect(webEmbedFromHref(href), href).toBeUndefined();
    }
  });
});

describe('web embed site', () => {
  it('names the site by its host', () => {
    expect(webEmbedSite('https://www.itch.io/games')).toBe('itch.io');
    expect(webEmbedSite('http://localhost:8080/')).toBe('localhost');
  });
});
