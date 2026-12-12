import type { CommentThread } from '@ariadne/contracts';
import { commentRange, type Editor } from '@ariadne/editor';
import { openThreads } from './arrange.ts';

/** The text of a thread's passage now, or undefined when it is gone. */
export function passageNow(
  editor: Editor | undefined,
  threadId: string,
): string | undefined {
  const range = editor && commentRange(editor, threadId);
  if (!editor || !range) return undefined;
  return editor.state.doc
    .textBetween(range.from, range.to, ' ', ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Where a thread's passage starts in the page, or undefined when it is gone. */
export function passageStart(
  editor: Editor | undefined,
  threadId: string,
): number | undefined {
  return editor ? commentRange(editor, threadId)?.from : undefined;
}

/** Changes when an open thread's passage moves or its text changes. */
export function passagesKey(
  editor: Editor | undefined,
  threads: readonly CommentThread[],
): string {
  return openThreads(threads)
    .map(
      (t) =>
        `${t.id}:${passageStart(editor, t.id) ?? '-'}:${passageNow(editor, t.id) ?? ''}`,
    )
    .join('|');
}
