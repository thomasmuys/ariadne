import { PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import * as Y from 'yjs';
import type { FileLookup } from '../files/markdown.ts';
import { fromMarkdown } from '../markdown/parse.ts';
import type { LabelNames } from '../markdown/tasks-block.ts';

/**
 * A suggestion's Markdown as page content, a Yjs update the editor turns
 * into blocks with its own schema. Links to pages and tasks become chips,
 * and a file link alone in its paragraph places that file again.
 */
export function contentUpdate(
  markdown: string,
  lookups: { labels: LabelNames; files: FileLookup },
): Uint8Array {
  const doc = new Y.Doc();
  try {
    const blocks = fromMarkdown(markdown, lookups);
    doc.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, blocks);
    return Y.encodeStateAsUpdate(doc);
  } finally {
    doc.destroy();
  }
}
