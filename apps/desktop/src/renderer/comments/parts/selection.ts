import { revealComment, setCommentThreads } from '@ariadne/editor';
import { openThreads } from './arrange.ts';
import type { CommentsContext } from './state.ts';

/**
 * Highlights the open threads' passages in the editor; the active one
 * stands out while the panel shows.
 */
export function highlightThreads(ctx: CommentsContext): void {
  const editor = ctx.editor();
  if (!editor) return;
  setCommentThreads(
    editor,
    openThreads(ctx.threads).map((t) => t.id),
    ctx.visible() ? ctx.active : null,
  );
}

/** Marks a thread as the one being looked at, and shows it if `reveal`. */
export function selectThread(
  ctx: CommentsContext,
  threadId: string | null,
  reveal: boolean,
): void {
  ctx.active = threadId;
  ctx.highlight();
  for (const item of ctx.root.querySelectorAll<HTMLElement>(
    'li[data-thread]',
  )) {
    item.classList.toggle('is-active', item.dataset.thread === threadId);
  }
  const editor = ctx.editor();
  if (reveal && threadId && editor) revealComment(editor, threadId);
}
