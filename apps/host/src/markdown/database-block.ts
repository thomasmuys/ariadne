import {
  DATABASE_BLOCK_LINK,
  DATABASE_BLOCK_NODE,
  databaseBlockAttrs,
  databaseBlockFromHref,
  databaseBlockHref,
} from '@ariadne/contracts';
import * as Y from 'yjs';
import type { TitleOf } from './chips.ts';
import { soleLink } from './sole-link.ts';

/*
 * A database block (#911), both ways. In Markdown it is a link to
 * `ariadne:database?id=…&view=…` alone in its paragraph, named after the
 * database, so agents see which database a page shows and can add one by
 * writing that line.
 */

/**
 * The block as `[Reading list](ariadne:database?id=…&view=…)`, or nothing
 * for a linked view still waiting for its database.
 */
export function databaseBlockMarkdown(
  node: Y.XmlElement,
  titleOf: TitleOf,
): string {
  const attrs = databaseBlockAttrs(node.getAttributes());
  if (!attrs.databaseId) return '';
  const title = (titleOf(attrs.databaseId) ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/([\\[\]])/g, '\\$1');
  return `[${title || 'Database'}](${databaseBlockHref(attrs)})`;
}

/** The block a paragraph line stands for, when it is just a link to one. */
export function databaseBlockFromLine(line: string): Y.XmlElement | undefined {
  const link = soleLink(line, DATABASE_BLOCK_LINK);
  const attrs = link && databaseBlockFromHref(DATABASE_BLOCK_LINK + link.rest);
  if (!attrs) return undefined;
  const element = new Y.XmlElement(DATABASE_BLOCK_NODE);
  element.setAttribute('databaseId', attrs.databaseId);
  element.setAttribute('viewId', attrs.viewId);
  return element;
}
