import { MAX_BOOKMARKS } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  bookmarksToSend,
  chromeBookmarks,
  htmlBookmarks,
  MAX_FOLDER_DEPTH,
} from './bookmark-files.ts';

/** Chrome's own layout, cut to what is read. */
const CHROME_FILE = JSON.stringify({
  checksum: 'abc',
  roots: {
    bookmark_bar: {
      type: 'folder',
      name: 'Bookmarks bar',
      children: [
        {
          type: 'url',
          name: 'Godot  Engine\n',
          url: 'https://godotengine.org/',
          // 2024-03-01T08:30:00Z in microseconds since 1601.
          date_added: '13353755400000000',
        },
        {
          type: 'folder',
          name: 'Work',
          children: [
            { type: 'url', name: 'Docs', url: 'https://docs.example.com/' },
            { type: 'url', name: 'Script', url: 'javascript:alert(1)' },
          ],
        },
      ],
    },
    other: {
      type: 'folder',
      children: [
        { type: 'url', name: 'Files', url: 'file:///etc/passwd' },
        { type: 'url', name: 'Later', url: 'http://later.example/' },
      ],
    },
    synced: { type: 'folder', children: [] },
  },
  version: 1,
});

describe('chromeBookmarks', () => {
  it('reads web bookmarks from every folder, in order, with their dates', () => {
    expect(chromeBookmarks(CHROME_FILE)).toEqual([
      {
        url: 'https://godotengine.org/',
        title: 'Godot Engine',
        addedAt: '2024-03-01T08:30:00.000Z',
      },
      { url: 'https://docs.example.com/', title: 'Docs' },
      { url: 'http://later.example/', title: 'Later' },
    ]);
  });

  it('refuses a file that is not one', () => {
    expect(() => chromeBookmarks('<html>')).toThrow(
      'isn’t a Chrome or Edge bookmarks file',
    );
    expect(() => chromeBookmarks('{"version": 1}')).toThrow(
      'isn’t a Chrome or Edge bookmarks file',
    );
  });

  it('stops going into folders past the deepest it reads', () => {
    let node: unknown = {
      type: 'url',
      name: 'Deep',
      url: 'https://deep.example/',
    };
    for (let i = 0; i < MAX_FOLDER_DEPTH + 5; i++) {
      node = { type: 'folder', children: [node] };
    }
    const shallow = { type: 'url', name: 'Top', url: 'https://top.example/' };
    const text = JSON.stringify({
      roots: { bookmark_bar: { type: 'folder', children: [shallow, node] } },
    });
    expect(chromeBookmarks(text)).toEqual([
      { url: 'https://top.example/', title: 'Top' },
    ]);
  });

  it('skips entries of the wrong shape', () => {
    const text = JSON.stringify({
      roots: {
        bookmark_bar: {
          type: 'folder',
          children: [null, 7, { type: 'url', url: 42 }, { children: 'no' }],
        },
        other: 'nothing',
      },
    });
    expect(chromeBookmarks(text)).toEqual([]);
  });
});

/** An export as Chrome writes it. */
const HTML_FILE = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1709281800" PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
    <DL><p>
        <DT><A HREF="https://godotengine.org/?a=1&amp;b=2" ADD_DATE="1709281800" ICON="data:image/png;base64,iVBORw0KGgo=">Godot &amp; friends &#8211; &#x2764;</A>
        <DT><A HREF="javascript:void(0)">Bookmarklet</A>
        <DT><a href="http://lower.example/">lower case</a>
        <DT><ABBR>not a link</ABBR>
    </DL><p>
    <DT><A HREF="https://no-date.example/" ADD_DATE="0">No date</A>
</DL><p>
`;

describe('htmlBookmarks', () => {
  it('reads web links with their titles and dates', () => {
    expect(htmlBookmarks(HTML_FILE)).toEqual([
      {
        url: 'https://godotengine.org/?a=1&b=2',
        title: 'Godot & friends – ❤',
        addedAt: '2024-03-01T08:30:00.000Z',
      },
      { url: 'http://lower.example/', title: 'lower case' },
      { url: 'https://no-date.example/', title: 'No date' },
    ]);
  });

  it('gets through broken markup without hanging', () => {
    const broken = '<a <a href="https://a.example/">A'.repeat(20_000) + '<a';
    const found = htmlBookmarks(broken);
    expect(found).toHaveLength(20_000);
    expect(found[0]).toEqual({ url: 'https://a.example/', title: 'A' });
    expect(htmlBookmarks('<a href="https://x.example/"')).toEqual([]);
    expect(htmlBookmarks('')).toEqual([]);
  });

  it('keeps its place after letters that grow when lowercased', () => {
    const text =
      '<DT><A HREF="https://istanbul.example/">İİİİ İstanbul</A>' +
      '<DT><A HREF="https://b.example/">B</A>';
    expect(htmlBookmarks(text)).toEqual([
      { url: 'https://istanbul.example/', title: 'İİİİ İstanbul' },
      { url: 'https://b.example/', title: 'B' },
    ]);
  });

  it('writes addresses as a browser would', () => {
    expect(
      htmlBookmarks(
        '<A HREF="HTTPS://Example.COM">E</A><A HREF="https://x.example/a\u0001b">X</A>',
      ),
    ).toEqual([
      { url: 'https://example.com/', title: 'E' },
      { url: 'https://x.example/a%01b', title: 'X' },
    ]);
  });
});

describe('bookmarksToSend', () => {
  it('sends each address once and at most the most a workspace keeps', () => {
    const many = Array.from({ length: MAX_BOOKMARKS + 3 }, (_, i) => ({
      url: `https://site${i}.example/`,
      title: '',
    }));
    const { bookmarks, left } = bookmarksToSend([many[0]!, ...many]);
    expect(bookmarks).toHaveLength(MAX_BOOKMARKS);
    expect(bookmarks[1]!.url).toBe('https://site1.example/');
    expect(left).toBe(3);
  });
});
