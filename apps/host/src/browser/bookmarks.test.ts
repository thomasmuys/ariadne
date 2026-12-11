import { MAX_BOOKMARKS } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { Bookmarks } from './bookmarks.ts';

let opened: OpenedDatabase;
let bookmarks: Bookmarks;
const NOW = '2026-12-11T09:00:00.000Z';

beforeEach(() => {
  opened = openDatabase(':memory:');
  bookmarks = new Bookmarks(opened.db, () => new Date(NOW));
});

afterEach(() => opened.close());

describe('Bookmarks.import', () => {
  it('adds new addresses once and keeps bookmarks already there', () => {
    bookmarks.add('https://godotengine.org/', 'My Godot');
    const changes: unknown[] = [];
    bookmarks.onChange((origin) => changes.push(origin));

    expect(
      bookmarks.import([
        { url: 'https://godotengine.org/', title: 'Godot Engine' },
        {
          url: 'https://docs.godotengine.org/',
          title: 'Godot Docs',
          addedAt: '2024-03-01T08:30:00Z',
        },
        { url: 'https://docs.godotengine.org/', title: 'Docs again' },
        {
          url: 'https://example.com/',
          title: 'From the future',
          addedAt: '2030-01-01T00:00:00.000Z',
        },
      ]),
    ).toEqual({ added: 2, existing: 1, overLimit: 0 });

    expect(
      bookmarks
        .matching('', 10)
        .map(({ url, title, createdAt }) => ({ url, title, createdAt })),
    ).toEqual([
      { url: 'https://example.com/', title: 'From the future', createdAt: NOW },
      { url: 'https://godotengine.org/', title: 'My Godot', createdAt: NOW },
      {
        url: 'https://docs.godotengine.org/',
        title: 'Godot Docs',
        createdAt: '2024-03-01T08:30:00.000Z',
      },
    ]);
    // One change for the whole import, for every connection.
    expect(changes).toEqual([undefined]);
    // The new ones are found by their words.
    expect(bookmarks.matching('docs', 10)).toHaveLength(1);
  });

  it('tells nobody when nothing was added', () => {
    bookmarks.add('https://godotengine.org/', 'Godot');
    const changes: unknown[] = [];
    bookmarks.onChange((origin) => changes.push(origin));
    expect(
      bookmarks.import([{ url: 'https://godotengine.org/', title: 'Godot' }]),
    ).toEqual({ added: 0, existing: 1, overLimit: 0 });
    expect(changes).toEqual([]);
  });

  it('stops at the most bookmarks a workspace keeps', () => {
    bookmarks.add('https://kept.example/', 'Kept');
    const many = Array.from({ length: MAX_BOOKMARKS }, (_, i) => ({
      url: `https://site${i}.example/`,
      title: `Site ${i}`,
    }));
    expect(
      bookmarks.import([
        { url: 'https://kept.example/', title: 'Kept' },
        ...many,
      ]),
    ).toEqual({ added: MAX_BOOKMARKS - 1, existing: 1, overLimit: 1 });
    expect(bookmarks.matching('', MAX_BOOKMARKS + 1)).toHaveLength(
      MAX_BOOKMARKS,
    );
  });
});
