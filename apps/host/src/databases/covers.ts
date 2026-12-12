import { fileIdFromUrl, PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { inArray } from 'drizzle-orm';
import * as Y from 'yjs';
import type { WorkspaceDb } from '../db/index.ts';
import { pageDocs } from '../db/schema.ts';
import { sliced } from '../page-rows.ts';
import { liveRowIds } from './row-values.ts';

/*
 * Gallery covers (#909): the first image in a row's page, read from its
 * stored content when a card asks. Only stored files count; a page's text
 * is untrusted, so the walk stops after so many blocks.
 */

/** Most blocks read in one page while looking for its first image. */
const MAX_BLOCKS = 2_000;

/** The first stored image in a page's content, in reading order. */
function firstImage(state: Uint8Array): string | null {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
    let left = MAX_BLOCKS;
    const walk = (node: Y.XmlFragment | Y.XmlElement): string | null => {
      for (const child of node.toArray()) {
        if (!(child instanceof Y.XmlElement)) continue;
        left -= 1;
        if (left < 0) return null;
        const src = child.getAttribute('src');
        if (
          child.nodeName === 'image' &&
          typeof src === 'string' &&
          fileIdFromUrl(src)
        ) {
          return src;
        }
        const inside = walk(child);
        if (inside !== null) return inside;
      }
      return null;
    };
    return walk(doc.getXmlFragment(PAGE_CONTENT_FIELD));
  } finally {
    doc.destroy();
  }
}

/** The first image of each live row of database `databaseId` among `ids`, in their order. */
export function coversOf(
  db: WorkspaceDb,
  databaseId: string,
  ids: readonly string[],
): { id: string; src: string | null }[] {
  const live = liveRowIds(db, databaseId, ids);
  const states = new Map<string, Uint8Array>();
  for (const slice of sliced([...live])) {
    for (const doc of db
      .select()
      .from(pageDocs)
      .where(inArray(pageDocs.pageId, slice))
      .all()) {
      states.set(doc.pageId, new Uint8Array(doc.state));
    }
  }
  return [...new Set(ids)].flatMap((id) => {
    if (!live.has(id)) return [];
    const state = states.get(id);
    return [{ id, src: state ? firstImage(state) : null }];
  });
}
