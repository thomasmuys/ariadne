import { TableKit } from '@tiptap/extension-table';
import StarterKit from '@tiptap/starter-kit';
import type { JSONContent } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';

// ProseMirror types toJSON as any; keep that upstream boundary in one place.
export function documentJSON(document: Node): JSONContent {
  return document.toJSON() as JSONContent;
}

// The proof owns no resource imports or active links. Pasted HTML is parsed
// through this schema; it is never inserted using dangerouslySetInnerHTML.
export function editorExtensions() {
  return [
    StarterKit.configure({ link: false, heading: { levels: [2, 3] } }),
    TableKit.configure({ table: { resizable: false } }),
  ];
}

export function paragraph(text: string): JSONContent {
  return { type: 'paragraph', content: [{ type: 'text', text }] };
}

export function sampleDocument(long = false): JSONContent {
  return {
    type: 'doc',
    content: [
      paragraph(
        'A little room to write. Select these words and try bold or italic.',
      ),
      {
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text: 'Things to explore' }],
      },
      paragraph(
        'Paste formatted text or a table here. Try your usual input language, then undo and redo.',
      ),
      {
        type: 'table',
        content: [
          ['Place', 'Observation'],
          ['Garden', 'Leave room for new ideas.'],
          ['Library', 'Return to the questions that matter.'],
        ].map((cells, row) => ({
          type: 'tableRow',
          content: cells.map((text) => ({
            type: row === 0 ? 'tableHeader' : 'tableCell',
            content: [paragraph(text)],
          })),
        })),
      },
      ...(long
        ? Array.from({ length: 1000 }, (_, index) =>
            paragraph(
              `Field note ${String(index + 1)}. A quiet walk leaves time to notice the changing light, collect a thought, and return to it later. This is generated sample text for the long-note editor exercise.`,
            ),
          )
        : []),
      paragraph('End of sample.'),
    ],
  };
}
