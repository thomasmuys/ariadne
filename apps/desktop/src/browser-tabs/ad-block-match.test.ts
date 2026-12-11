import { FiltersEngine } from '@ghostery/adblocker';
import { describe, expect, it } from 'vitest';
import { cosmeticsFor, matchRequest, parseDomNames } from './ad-block-match.ts';

const engine = FiltersEngine.parse(
  [
    '||ads.example^',
    '||tracker.example^$third-party',
    '||cdn.example/ad-script.js$script,redirect=noopjs',
    'news.example##.banner-ad',
    '##.sponsored',
  ].join('\n'),
);
engine.updateResources(
  JSON.stringify({
    redirects: [
      {
        name: 'noop.js',
        aliases: ['noopjs'],
        body: '(function(){})();',
        contentType: 'application/javascript',
      },
    ],
    scriptlets: [],
  }),
  'test',
);

const request = (
  url: string,
  resourceType = 'script',
  sourceUrl = 'https://news.example/',
) => ({
  id: 1,
  url,
  resourceType,
  sourceUrl,
});

describe('matchRequest', () => {
  it('cancels a request the lists name', () => {
    expect(matchRequest(engine, request('https://ads.example/x.js'))).toEqual({
      cancel: true,
    });
  });

  it('lets other requests through', () => {
    expect(
      matchRequest(engine, request('https://news.example/app.js')),
    ).toEqual({});
  });

  it('judges third parties by the page that asked', () => {
    const url = 'https://tracker.example/pixel.gif';
    expect(matchRequest(engine, request(url, 'image'))).toEqual({
      cancel: true,
    });
    expect(
      matchRequest(engine, request(url, 'image', 'https://tracker.example/')),
    ).toEqual({});
  });

  it('never blocks the page itself', () => {
    expect(
      matchRequest(engine, request('https://ads.example/', 'mainFrame')),
    ).toEqual({});
  });

  it('swaps a script for a stand-in where the lists say so', () => {
    const verdict = matchRequest(
      engine,
      request('https://cdn.example/ad-script.js'),
    );
    expect(verdict.redirectURL).toMatch(/^data:application\/javascript/);
  });
});

describe('cosmeticsFor', () => {
  const caller = { frameId: 1, processId: 1 };

  it('hides the site’s own ads when the page starts', () => {
    const found = cosmeticsFor(
      engine,
      'https://news.example/',
      undefined,
      caller,
    );
    expect(found?.styles).toContain('.banner-ad');
  });

  it('hides what the page found later', () => {
    const found = cosmeticsFor(
      engine,
      'https://other.example/',
      { classes: ['sponsored'], ids: [], hrefs: [] },
      caller,
    );
    expect(found?.styles).toContain('.sponsored');
  });
});

describe('parseDomNames', () => {
  it('keeps only short strings, and not too many', () => {
    const names = parseDomNames({
      classes: ['a', 3, 'x'.repeat(2000), ...Array<string>(6000).fill('b')],
      ids: 'nope',
      lifecycle: 'x'.repeat(100),
    });
    expect(names?.classes[0]).toBe('a');
    expect(names?.classes).toHaveLength(4998);
    expect(names?.ids).toEqual([]);
    expect(names?.hrefs).toEqual([]);
    expect(names?.lifecycle).toBeUndefined();
    expect(parseDomNames('text')).toBeUndefined();
  });
});
