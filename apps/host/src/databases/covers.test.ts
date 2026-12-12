import { fileUrl, PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { editPage, paragraph } from '../page-edit.ts';
import { PageStore } from '../pages.ts';
import { coversOf } from './covers.ts';

/* A gallery card's cover: the first image in its row's page (#909). */

const PHOTO = fileUrl('0b7c3a2e-8f6d-4c1a-9e5b-2d4f6a8c0e1f');
const SECOND = fileUrl('1c8d4b3f-9a7e-4d2b-8f6c-3e5a7b9d1f2a');

let database: OpenedDatabase;
let pages: PageStore;
let recipes: string;

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  recipes = pages.create(null, 'Recipes').id;
  pages.setDatabase(recipes, true);
});
afterEach(() => database.close());

const image = (src: string) => {
  const node = new Y.XmlElement('image');
  node.setAttribute('src', src);
  return node;
};

function rowWith(title: string, blocks: Y.XmlElement[]): string {
  const { id } = pages.create(recipes, title);
  editPage(pages, id, (doc) =>
    doc.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, blocks),
  );
  return id;
}

describe('covers', () => {
  it('finds each row’s first stored image, in reading order', () => {
    const quote = new Y.XmlElement('blockquote');
    quote.insert(0, [image(PHOTO)]);
    const soup = rowWith('Soup', [paragraph('Warm'), quote, image(SECOND)]);
    const bread = rowWith('Bread', [paragraph('No picture')]);

    expect(coversOf(database.db, recipes, [soup, bread])).toEqual([
      { id: soup, src: PHOTO },
      { id: bread, src: null },
    ]);
  });

  it('skips images from outside and rows of other pages', () => {
    const cake = rowWith('Cake', [image('https://example.com/x.png')]);
    const elsewhere = pages.create(null, 'Notes').id;

    expect(coversOf(database.db, recipes, [cake, elsewhere])).toEqual([
      { id: cake, src: null },
    ]);
  });
});
