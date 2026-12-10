import { PAGE_CONTENT_FIELD, type LinkPreview } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Clipper } from './clips.ts';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { toMarkdown } from './markdown/write.ts';
import { type PageChange, PageStore } from './pages.ts';

const FILE_ID = '0123456789abcdef0123456789abcdef';

let database: OpenedDatabase;
let pages: PageStore;
let previews: Map<string, LinkPreview>;
let clipper: Clipper;

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  previews = new Map();
  clipper = new Clipper({
    pages,
    preview: (url) =>
      Promise.resolve(
        previews.get(url) ?? {
          url,
          title: '',
          description: '',
          siteName: '',
          image: null,
        },
      ),
  });
});
afterEach(() => database.close());

function read<T>(id: string, look: (doc: Y.Doc) => T): T {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, pages.load(id));
    return look(doc);
  } finally {
    doc.destroy();
  }
}

const markdown = (id: string) => read(id, (doc) => toMarkdown(doc));

function cards(id: string): Record<string, unknown>[] {
  return read(id, (doc) =>
    doc
      .getXmlFragment(PAGE_CONTENT_FIELD)
      .toArray()
      .filter(
        (node): node is Y.XmlElement =>
          node instanceof Y.XmlElement && node.nodeName === 'linkCard',
      )
      .map((node) => node.getAttributes()),
  );
}

describe('Clipper.text', () => {
  it('adds a line naming the web page, then the text, after what is there', () => {
    const page = pages.create(null, 'Research');
    clipper.text(page.id, { url: 'https://a.example/', title: 'x' }, 'First');
    const blocks = clipper.text(
      page.id,
      { url: 'https://b.example/post', title: 'A  post\nabout [maps]' },
      '## Maps\n\nThey **fold**.\n\n- one\n- two',
    );
    expect(blocks).toBe(4);
    expect(markdown(page.id)).toBe(
      [
        'From [x](https://a.example/)',
        'First',
        'From [A post about \\[maps\\]](https://b.example/post)',
        '## Maps',
        'They **fold**.',
        '- one\n- two',
      ].join('\n\n'),
    );
  });

  it('reads text the web page reader escaped back as that text', () => {
    const page = pages.create(null, 'Research');
    clipper.text(
      page.id,
      { url: 'https://b.example/', title: 'B' },
      [
        '\\# Not a heading',
        '\\- not a list',
        '2\\) nor this',
        '\\[a\\](ariadne:page/x) \\*b\\* \\_c\\_ \\`d\\` \\~e\\~ \\<details\\> a\\|b \\\\',
      ].join('\n\n'),
    );
    const texts = read(page.id, (doc) =>
      doc
        .getXmlFragment(PAGE_CONTENT_FIELD)
        .toArray()
        .slice(1)
        .map((node) =>
          node instanceof Y.XmlElement
            ? `${node.nodeName}: ${node
                .toArray()
                .map((run) =>
                  run instanceof Y.XmlText
                    ? (run.toDelta() as { insert: string }[])
                        .map((op) => op.insert)
                        .join('')
                    : '',
                )
                .join('')}`
            : '',
        ),
    );
    expect(texts).toEqual([
      'paragraph: # Not a heading',
      'paragraph: - not a list',
      'paragraph: 2) nor this',
      'paragraph: [a](ariadne:page/x) *b* _c_ `d` ~e~ <details> a|b \\',
    ]);
  });

  it('names the site when the web page has no title', () => {
    const page = pages.create(null, 'Research');
    clipper.text(page.id, { url: 'https://www.b.example/a', title: ' ' }, 'Hi');
    expect(markdown(page.id)).toBe(
      'From [www.b.example](https://www.b.example/a)\n\nHi',
    );
  });

  it('keeps links to pages out of reach of clipped text', () => {
    const page = pages.create(null, 'Research');
    clipper.text(
      page.id,
      { url: 'https://b.example/', title: 'B' },
      '[run](javascript:alert(1))',
    );
    expect(markdown(page.id)).toBe('From [B](https://b.example/)\n\nrun');
  });

  it('refuses more blocks than a page takes at once', () => {
    const page = pages.create(null, 'Research');
    expect(() =>
      clipper.text(
        page.id,
        { url: 'https://b.example/', title: 'B' },
        '- a\n'.repeat(3000),
      ),
    ).toThrow('That is too much to clip at once.');
    expect(markdown(page.id)).toBe('');
  });

  it('tells every client, the one that clipped included', () => {
    const page = pages.create(null, 'Research');
    const changes: PageChange[] = [];
    pages.onChange((change) => changes.push(change));
    clipper.text(page.id, { url: 'https://b.example/', title: 'B' }, 'Hi');
    expect(changes).toContainEqual(
      expect.objectContaining({ id: page.id, origin: undefined }),
    );
  });

  it('refuses a page in the trash', () => {
    const page = pages.create(null, 'Research');
    pages.delete(page.id);
    expect(() =>
      clipper.text(page.id, { url: 'https://b.example/', title: 'B' }, 'Hi'),
    ).toThrow('Page not found');
  });
});

describe('Clipper.link', () => {
  it('adds a card with what the host found about the web page', async () => {
    const page = pages.create(null, 'Research');
    previews.set('https://b.example/', {
      url: 'https://b.example/home',
      title: 'B home',
      description: 'All about B',
      siteName: 'B',
      image: FILE_ID,
    });
    await clipper.link(page.id, { url: 'https://b.example/', title: 'Tab' });
    expect(cards(page.id)).toEqual([
      {
        url: 'https://b.example/home',
        title: 'B home',
        description: 'All about B',
        siteName: 'B',
        image: `ariadne-file://files/${FILE_ID}`,
      },
    ]);
  });

  it("falls back to the tab's title when the web page can't be fetched", async () => {
    const page = pages.create(null, 'Research');
    await clipper.link(page.id, {
      url: 'https://intranet.example/',
      title: ' Team\nwiki ',
    });
    expect(cards(page.id)).toEqual([
      {
        url: 'https://intranet.example/',
        title: 'Team wiki',
        description: '',
        siteName: '',
        image: '',
      },
    ]);
  });

  it('refuses a missing page before fetching anything', async () => {
    const fetched: string[] = [];
    const strict = new Clipper({
      pages,
      preview: (url) => {
        fetched.push(url);
        return Promise.reject(new Error('should not fetch'));
      },
    });
    await expect(
      strict.link('7d9e0a52-5f43-4d38-9a43-3b0d8f0a1c11', {
        url: 'https://b.example/',
        title: 'B',
      }),
    ).rejects.toThrow('Page not found');
    expect(fetched).toEqual([]);
  });
});
