import { parseItemId, type ItemId } from './identity.ts';

/** Application-owned v1 document. Node names deliberately match the bounded editor schema. */
export interface EditorNode {
  readonly type: string;
  readonly attrs?: Readonly<Record<string, unknown>>;
  readonly content?: readonly EditorNode[];
  readonly text?: string;
  readonly marks?: readonly EditorMark[];
}
export interface EditorMark {
  readonly type: string;
  readonly attrs?: Readonly<Record<string, unknown>>;
}
export interface EditorDocument {
  readonly formatVersion: 1;
  readonly document: EditorNode;
}

declare const anchorIdBrand: unique symbol;
export type AnchorId = string & { readonly [anchorIdBrand]: true };

export function parseAnchorId(value: unknown): AnchorId {
  try {
    return parseItemId(value) as string as AnchorId;
  } catch {
    throw new Error('Invalid editor anchor ID');
  }
}

export class UnsupportedEditorNode extends Error {}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error('Invalid editor document object');
  return value as Record<string, unknown>;
}
function exact(value: Record<string, unknown>, keys: readonly string[]): void {
  if (Object.keys(value).some((key) => !keys.includes(key)))
    throw new Error('Invalid editor document fields');
}
function children(value: unknown): readonly EditorNode[] {
  if (!Array.isArray(value)) throw new Error('Invalid editor node content');
  return value.map(validateNode);
}
function attrs(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (value === undefined) return {};
  const result = object(value);
  exact(result, keys);
  return result;
}
function marks(value: unknown): readonly EditorMark[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error('Invalid editor marks');
  return value.map((candidate: unknown) => {
    const mark = object(candidate);
    exact(mark, ['type', 'attrs']);
    if (!['bold', 'italic', 'strike', 'code'].includes(String(mark.type)))
      throw new UnsupportedEditorNode(
        `Unsupported editor mark: ${String(mark.type)}`,
      );
    if (
      mark.attrs !== undefined &&
      Object.keys(object(mark.attrs)).length !== 0
    )
      throw new Error('Invalid editor mark attributes');
    return { type: mark.type as string };
  });
}
function validateNode(value: unknown): EditorNode {
  const node = object(value);
  exact(node, ['type', 'attrs', 'content', 'text', 'marks']);
  if (typeof node.type !== 'string')
    throw new Error('Invalid editor node type');
  const type = node.type;
  if (
    ![
      'doc',
      'paragraph',
      'heading',
      'bulletList',
      'orderedList',
      'listItem',
      'blockquote',
      'codeBlock',
      'horizontalRule',
      'hardBreak',
      'text',
      'table',
      'tableRow',
      'tableCell',
      'tableHeader',
      'itemReference',
      'anchor',
    ].includes(type)
  )
    throw new UnsupportedEditorNode(`Unsupported editor node: ${type}`);
  if (type === 'text') {
    if (
      typeof node.text !== 'string' ||
      node.text.length === 0 ||
      node.content !== undefined ||
      node.attrs !== undefined
    )
      throw new Error('Invalid editor text node');
    const parsedMarks = marks(node.marks);
    return {
      type,
      text: node.text,
      ...(parsedMarks ? { marks: parsedMarks } : {}),
    };
  }
  if (node.text !== undefined || node.marks !== undefined)
    throw new Error('Invalid editor node fields');
  if (type === 'itemReference') {
    const details = attrs(node.attrs, ['itemId', 'anchorId', 'label']);
    if (node.content !== undefined || typeof details.label !== 'string')
      throw new Error('Invalid item reference');
    const itemId: ItemId = parseItemId(details.itemId);
    return {
      type,
      attrs: {
        itemId,
        ...(details.anchorId === undefined
          ? {}
          : { anchorId: parseAnchorId(details.anchorId) }),
        label: details.label,
      },
    };
  }
  if (type === 'anchor') {
    const details = attrs(node.attrs, ['anchorId']);
    if (node.content !== undefined) throw new Error('Invalid editor anchor');
    return { type, attrs: { anchorId: parseAnchorId(details.anchorId) } };
  }
  if (type === 'hardBreak' || type === 'horizontalRule') {
    if (node.content !== undefined || Object.keys(attrs(node.attrs, [])).length)
      throw new Error('Invalid leaf editor node');
    return { type };
  }
  const allowed =
    type === 'heading'
      ? ['level']
      : type === 'orderedList'
        ? ['start', 'type']
        : type === 'bulletList'
          ? ['type']
          : type === 'codeBlock'
            ? ['language']
            : type === 'tableCell' || type === 'tableHeader'
              ? ['colspan', 'rowspan', 'colwidth', 'align']
              : [];
  const details = attrs(node.attrs, allowed);
  if (type === 'heading' && details.level !== 2 && details.level !== 3)
    throw new Error('Invalid heading level');
  if (
    type === 'orderedList' &&
    details.start !== undefined &&
    (!Number.isInteger(details.start) || (details.start as number) < 1)
  )
    throw new Error('Invalid list start');
  if (type === 'tableCell' || type === 'tableHeader') {
    for (const key of ['colspan', 'rowspan'])
      if (
        details[key] !== undefined &&
        (!Number.isInteger(details[key]) || (details[key] as number) < 1)
      )
        throw new Error('Invalid table span');
    if (
      details.colwidth !== undefined &&
      details.colwidth !== null &&
      (!Array.isArray(details.colwidth) ||
        details.colwidth.some(
          (width: unknown) => !Number.isInteger(width) || (width as number) < 1,
        ))
    )
      throw new Error('Invalid table column widths');
    if (
      details.align !== undefined &&
      details.align !== null &&
      (typeof details.align !== 'string' ||
        !['left', 'center', 'right'].includes(details.align))
    )
      throw new Error('Invalid table alignment');
  }
  // ProseMirror omits `content` when an editable text block is cleared.
  const content =
    node.content === undefined &&
    (type === 'paragraph' || type === 'heading' || type === 'codeBlock')
      ? []
      : children(node.content);
  const inline = ['text', 'hardBreak', 'itemReference', 'anchor'];
  const block = [
    'paragraph',
    'heading',
    'bulletList',
    'orderedList',
    'blockquote',
    'codeBlock',
    'horizontalRule',
    'table',
  ];
  const permitted =
    type === 'doc' ||
    type === 'blockquote' ||
    type === 'listItem' ||
    type === 'tableCell' ||
    type === 'tableHeader'
      ? block
      : type === 'paragraph' || type === 'heading'
        ? inline
        : type === 'codeBlock'
          ? ['text']
          : type === 'bulletList' || type === 'orderedList'
            ? ['listItem']
            : type === 'table'
              ? ['tableRow']
              : ['tableCell', 'tableHeader'];
  if (content.some((child) => !permitted.includes(child.type)))
    throw new Error('Invalid editor node structure');
  if (type === 'doc' && content.length === 0)
    throw new Error('Editor document needs a block');
  if (
    ([
      'bulletList',
      'orderedList',
      'table',
      'tableRow',
      'blockquote',
      'tableCell',
      'tableHeader',
    ].includes(type) &&
      content.length === 0) ||
    (type === 'listItem' && content[0]?.type !== 'paragraph')
  )
    throw new Error('Invalid editor node structure');
  return {
    type,
    ...(Object.keys(details).length ? { attrs: details } : {}),
    content,
  };
}

export function parseEditorDocument(value: unknown): EditorDocument {
  const envelope = object(value);
  exact(envelope, ['formatVersion', 'document']);
  if (envelope.formatVersion !== 1)
    throw new UnsupportedEditorNode('Unsupported editor document version');
  const document = validateNode(envelope.document);
  if (document.type !== 'doc')
    throw new Error('Editor document root must be doc');
  const anchorIds = new Set<string>();
  function checkAnchors(node: EditorNode): void {
    if (node.type === 'anchor') {
      const id = node.attrs?.anchorId as AnchorId;
      if (anchorIds.has(id)) throw new Error('Duplicate editor anchor ID');
      anchorIds.add(id);
    }
    for (const child of node.content ?? []) checkAnchors(child);
  }
  checkAnchors(document);
  return { formatVersion: 1, document };
}

export function plainText(document: EditorDocument): string {
  const lines: string[] = [];
  function visit(node: EditorNode): string {
    if (node.type === 'text') return node.text ?? '';
    if (node.type === 'hardBreak') return '\n';
    if (node.type === 'anchor') return '';
    if (node.type === 'itemReference')
      return typeof node.attrs?.label === 'string' ? node.attrs.label : '';
    const parts = (node.content ?? []).map(visit);
    if (['paragraph', 'heading', 'codeBlock'].includes(node.type))
      return parts.join('');
    if (node.type === 'tableRow') return parts.join('\t');
    return parts.join('\n');
  }
  for (const block of document.document.content ?? []) lines.push(visit(block));
  return lines.join('\n');
}

/** Derived export representations; neither representation is a write authority. */
export function exportEditorDocument(
  document: EditorDocument,
  format: 'text' | 'json',
): string {
  const validated = parseEditorDocument(document);
  return format === 'text'
    ? plainText(validated)
    : JSON.stringify(validated, null, 2);
}

export function documentFromPlainText(text: string): EditorDocument {
  return {
    formatVersion: 1,
    document: {
      type: 'doc',
      content: text.split('\n').map((line) => ({
        type: 'paragraph',
        content: line ? [{ type: 'text', text: line }] : [],
      })),
    },
  };
}
