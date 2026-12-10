import {
  ARTIFACT_EMBED_NODE,
  ARTIFACT_LINK_PREFIX,
  ArtifactId,
  MAX_ARTIFACT_TITLE_CHARS,
} from '@ariadne/contracts';
import * as Y from 'yjs';

/*
 * An artifact embedded in a page, both ways. In Markdown it is a link to
 * `ariadne:artifact/<id>` alone in its paragraph, so agents embed one by
 * adding that line to a page.
 */

/** The line that embeds an artifact: `[Title](ariadne:artifact/<id>)`. */
export function artifactLine(id: string, title: string): string {
  const label = title
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/([\\[\]])/g, '\\$1');
  return `[${label || 'Artifact'}](${ARTIFACT_LINK_PREFIX}${id})`;
}

/**
 * The embed as Markdown, with the title it had when embedded: agents read
 * a page's text, and the current title is a `list_artifacts` away.
 */
export function artifactMarkdown(node: Y.XmlElement): string {
  const id = node.getAttribute('artifactId') as unknown;
  const title = node.getAttribute('title') as unknown;
  if (typeof id !== 'string' || !ArtifactId.safeParse(id).success) return '';
  return artifactLine(id, typeof title === 'string' ? title : '');
}

/**
 * The embed a paragraph line stands for, when the line is just a link to an
 * artifact. Read with string searches, not a regex: the line is untrusted.
 */
export function artifactFromLine(line: string): Y.XmlElement | undefined {
  const trimmed = line.trim();
  const marker = `](${ARTIFACT_LINK_PREFIX}`;
  const at = trimmed.lastIndexOf(marker);
  if (!trimmed.startsWith('[') || !trimmed.endsWith(')') || at < 1)
    return undefined;
  const id = trimmed.slice(at + marker.length, -1);
  if (!ArtifactId.safeParse(id).success) return undefined;
  const title = label(trimmed.slice(1, at));
  if (title === undefined) return undefined;
  const element = new Y.XmlElement(ARTIFACT_EMBED_NODE);
  element.setAttribute('artifactId', id);
  element.setAttribute('title', title.slice(0, MAX_ARTIFACT_TITLE_CHARS));
  return element;
}

/** A link's label without its escapes, or undefined if it holds another link. */
function label(raw: string): string | undefined {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const char = raw[i]!;
    if (char === '\\' && i + 1 < raw.length) {
      out += raw[i + 1]!;
      i++;
    } else if (char === '[' || char === ']') {
      return undefined;
    } else {
      out += char;
    }
  }
  return out;
}
