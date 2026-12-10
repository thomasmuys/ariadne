import {
  WEB_EMBED_LINK,
  WEB_EMBED_NODE,
  webEmbedFromHref,
  webEmbedHeight,
  webEmbedHref,
  webEmbedSite,
  webUrl,
} from '@ariadne/contracts';
import * as Y from 'yjs';
import { soleLink } from './sole-link.ts';

/*
 * A web embed, both ways. In Markdown it is a link to `ariadne:web?…` alone
 * in its paragraph, the address and height in the query, so agents see which
 * page it shows and can add one by writing that line.
 */

/** The embed as `[example.com](ariadne:web?height=480&url=…)`. */
export function webEmbedMarkdown(node: Y.XmlElement): string {
  const url = webUrl(node.getAttribute('url'));
  if (!url) return '';
  const height = webEmbedHeight(node.getAttribute('height'));
  const label = webEmbedSite(url).replace(/([\\[\]])/g, '\\$1');
  return `[${label}](${webEmbedHref({ url, height })})`;
}

/** The embed a paragraph line stands for, when it is just a link to one. */
export function webEmbedFromLine(line: string): Y.XmlElement | undefined {
  const link = soleLink(line, WEB_EMBED_LINK);
  const embed = link && webEmbedFromHref(WEB_EMBED_LINK + link.rest);
  if (!embed) return undefined;
  const element = new Y.XmlElement(WEB_EMBED_NODE);
  element.setAttribute('url', embed.url);
  // Yjs keeps attributes as given; the editor reads a number.
  element.setAttribute('height', embed.height as unknown as string);
  return element;
}
