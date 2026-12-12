import { positionBetween, type Page, type RowAuthor } from '@ariadne/contracts';
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import { pageAuthors } from './db/databases-schema.ts';
import { pageDocs, pages } from './db/schema.ts';
import { endPosition, type Siblings } from './page-positions.ts';
import { now, type Tx } from './page-rows.ts';

// An empty update holds no client id or content. Each page stores its own
// copy of these bytes and gets its own document when opened.
export const EMPTY_PAGE = Buffer.from(Y.encodeStateAsUpdate(new Y.Doc()));

export interface NewPage {
  title: string;
  icon?: string;
  isTemplate?: boolean;
}

/** Append siblings in one transaction, preparing the three inserts once. */
export function appendPages(tx: Tx, at: Siblings, author: RowAuthor) {
  const id = sql.placeholder('id');
  const time = sql.placeholder('updatedAt');
  const page = tx
    .insert(pages)
    .values({
      ...at,
      id,
      title: sql.placeholder('title'),
      icon: sql.placeholder('icon'),
      isTemplate: sql.placeholder('isTemplate'),
      position: sql.placeholder('position'),
      createdAt: time,
      updatedAt: time,
    })
    .prepare();
  const doc = tx
    .insert(pageDocs)
    .values({ pageId: id, state: EMPTY_PAGE })
    .prepare();
  const by = tx
    .insert(pageAuthors)
    .values({ pageId: id, createdBy: author, editedBy: author })
    .prepare();
  let next: number | undefined;
  return ({ title, icon = '', isTemplate = false }: NewPage): Page => {
    // Look up the end only once, unless a crowded end needs spreading.
    const position = next ?? endPosition(tx, at);
    const made = {
      ...at,
      id: randomUUID(),
      title,
      icon,
      isTemplate,
      position,
      updatedAt: now(),
      isDatabase: false,
    };
    page.run(made);
    doc.run(made);
    by.run(made);
    next = positionBetween(position, undefined);
    return made;
  };
}
