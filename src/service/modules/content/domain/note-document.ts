import {
  parseEditorDocument,
  type EditorDocument,
  type EditorNode,
} from './editor-document.ts';

/** Note preview content has no accepted item references or external resources. */
export function parseNoteDocument(value: unknown): EditorDocument {
  const document = parseEditorDocument(value);
  function inspect(node: EditorNode): void {
    if (node.type === 'itemReference')
      throw new Error('Item references are not supported in notes yet');
    for (const child of node.content ?? []) inspect(child);
  }
  inspect(document.document);
  if (JSON.stringify(document).length > 2_000_000)
    throw new Error('Note is too large');
  return document;
}
