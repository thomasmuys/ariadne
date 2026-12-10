import {
  FILE_NODE,
  FILE_URL_SCHEME,
  fileIdFromUrl,
  fileUrl,
  MAX_FILE_NAME_CHARS,
  type FileId,
  type StoredFile,
} from '@ariadne/contracts';
import * as Y from 'yjs';
import { escape } from '../markdown/chips.ts';
import { soleLink } from '../markdown/sole-link.ts';

/*
 * A file block, both ways. In Markdown it is a link to its stored file,
 * `[name](ariadne-file://files/<id>)`, alone in its paragraph, so agents
 * read which file a page holds and place it again by writing that line.
 */

/** What the host stores under an id, or undefined when nothing is. */
export type FileLookup = (id: FileId) => StoredFile | undefined;

const FILE_LINK = `${FILE_URL_SCHEME}://files/`;

/** A file block as a link to its stored file, named as the page shows it. */
export function fileMarkdown(node: Y.XmlElement): string | undefined {
  const src = node.getAttribute('src') as unknown;
  const id = typeof src === 'string' ? fileIdFromUrl(src) : undefined;
  if (!id) return undefined;
  const name = node.getAttribute('name') as unknown;
  return `[${escape(fileName(name) || 'File')}](${fileUrl(id)})`;
}

/**
 * The file block a paragraph line stands for, when it is just a link to a
 * file the host stores. Its type and size come from the store, never from
 * the Markdown, and nothing is fetched: any other link stays text. A plain
 * link to a stored image makes a file block too, as the page wrote it.
 */
export function fileFromLine(
  line: string,
  lookup: FileLookup,
): Y.XmlElement | undefined {
  const link = soleLink(line, FILE_LINK);
  if (!link) return undefined;
  const id = fileIdFromUrl(FILE_LINK + link.rest);
  const stored = id && lookup(id);
  if (!stored) return undefined;
  return fileBlock(stored, link.label);
}

/** A file block for a stored file, under `name`. */
export function fileBlock(stored: StoredFile, name: string): Y.XmlElement {
  const element = new Y.XmlElement(FILE_NODE);
  element.setAttribute('src', fileUrl(stored.id));
  element.setAttribute('name', fileName(name));
  element.setAttribute('type', stored.type);
  // Yjs keeps attributes as given; the editor reads a number.
  element.setAttribute('size', stored.size as unknown as string);
  return element;
}

/** A name on one line, as long as a block keeps it. */
function fileName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, MAX_FILE_NAME_CHARS);
}
