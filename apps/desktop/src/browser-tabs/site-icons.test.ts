import { MAX_SITE_ICON_BYTES, type SiteIcon } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  dataIcon,
  ICON_REFRESH_MS,
  iconOf,
  readCapped,
  SiteIcons,
  type FetchedIcon,
} from './site-icons.ts';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]);
const ICO = new Uint8Array([0, 0, 1, 0, 1, 0]);

function setUp() {
  let now = 1_000_000;
  const recorded: { url: string; icon: SiteIcon }[] = [];
  const fetched: string[] = [];
  const icons = new SiteIcons({
    record: (url, icon) => recorded.push({ url, icon }),
    now: () => now,
  });
  const fetch = (answer: FetchedIcon | Error | undefined) => (url: string) => {
    fetched.push(url);
    return answer instanceof Error
      ? Promise.reject(answer)
      : Promise.resolve(answer);
  };
  return {
    icons,
    recorded,
    fetched,
    fetch,
    later: (ms: number) => (now += ms),
  };
}

describe('SiteIcons', () => {
  it('keeps the first web icon a page names for its site', async () => {
    const { icons, recorded, fetched, fetch } = setUp();
    await icons.seen(
      'https://github.com/a',
      ['javascript:alert(1)', 'https://github.com/favicon.ico'],
      fetch({ bytes: PNG, contentType: 'image/png' }),
    );

    expect(fetched).toEqual(['https://github.com/favicon.ico']);
    expect(recorded).toEqual([
      {
        url: 'https://github.com/a',
        icon: { type: 'image/png', data: Buffer.from(PNG).toString('base64') },
      },
    ]);
  });

  it('fetches a site’s icon once a day at most', async () => {
    const { icons, fetched, fetch, later } = setUp();
    const answer = fetch({ bytes: ICO, contentType: '' });
    await icons.seen(
      'https://a.example/1',
      ['https://a.example/i.ico'],
      answer,
    );
    await icons.seen(
      'https://a.example/2',
      ['https://a.example/i.ico'],
      answer,
    );
    later(ICON_REFRESH_MS);
    await icons.seen(
      'https://a.example/3',
      ['https://a.example/i.ico'],
      answer,
    );

    expect(fetched).toHaveLength(2);
  });

  it('tries again on the next visit after a fetch failed', async () => {
    const { icons, fetched, fetch } = setUp();
    const failing = fetch(new Error('offline'));
    await icons.seen('https://a.example/', ['https://a.example/i'], failing);
    await icons.seen('https://a.example/', ['https://a.example/i'], failing);

    expect(fetched).toHaveLength(2);
  });

  it('reads a data: icon without fetching', async () => {
    const { icons, recorded, fetched, fetch } = setUp();
    const data = `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`;
    await icons.seen('https://a.example/', [data], fetch(undefined));

    expect(fetched).toEqual([]);
    expect(recorded[0]?.icon.type).toBe('image/png');
  });

  it('skips pages that are not on the web', async () => {
    const { icons, fetched, fetch } = setUp();
    await icons.seen('', ['https://a.example/i'], fetch(undefined));
    await icons.seen('file:///etc/passwd', ['https://a/i'], fetch(undefined));

    expect(fetched).toEqual([]);
  });
});

describe('iconOf', () => {
  it('tells the picture type from its bytes, whatever the header says', () => {
    expect(iconOf(PNG, 'text/html')?.type).toBe('image/png');
    expect(iconOf(ICO, 'image/png')?.type).toBe('image/x-icon');
    expect(iconOf(new Uint8Array([0xff, 0xd8, 0xff, 0]), '')?.type).toBe(
      'image/jpeg',
    );
  });

  it('takes an SVG only when its header says so and it is one', () => {
    const svg = new TextEncoder().encode('<?xml?><svg xmlns="x"></svg>');
    expect(iconOf(svg, 'image/svg+xml; charset=utf-8')?.type).toBe(
      'image/svg+xml',
    );
    expect(iconOf(svg, 'text/plain')).toBeUndefined();
    const html = new TextEncoder().encode('<html>not found</html>');
    expect(iconOf(html, 'image/svg+xml')).toBeUndefined();
  });

  it('refuses empty and oversized icons', () => {
    expect(iconOf(new Uint8Array(), 'image/png')).toBeUndefined();
    const big = new Uint8Array(MAX_SITE_ICON_BYTES + 1);
    big.set(PNG);
    expect(iconOf(big, 'image/png')).toBeUndefined();
  });
});

describe('dataIcon', () => {
  it('reads base64 and plain data addresses', () => {
    expect(
      dataIcon('data:image/svg+xml,%3Csvg%20xmlns%3D%22x%22%3E%3C/svg%3E'),
    ).toEqual({
      type: 'image/svg+xml',
      data: Buffer.from('<svg xmlns="x"></svg>').toString('base64'),
    });
    expect(dataIcon('data:image/png;base64')).toBeUndefined();
    expect(
      dataIcon(`data:image/png;BASE64,${Buffer.from(PNG).toString('base64')}`)
        ?.type,
    ).toBe('image/png');
    expect(dataIcon('data:image/svg+xml,%E0%A4%A')).toBeUndefined();
  });
});

describe('readCapped', () => {
  it('stops reading past the limit', async () => {
    const response = new Response(new Uint8Array(100));
    expect((await readCapped(response, 10))?.length).toBe(11);
    expect((await readCapped(new Response('abc'), 10))?.length).toBe(3);
    expect(
      await readCapped(new Response('x', { status: 404 }), 10),
    ).toBeUndefined();
  });
});
