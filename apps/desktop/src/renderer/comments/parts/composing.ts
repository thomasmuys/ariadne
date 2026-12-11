import {
  beginComment,
  cancelComment,
  commitComment,
  removeComment,
} from '@ariadne/editor';
import type { CommentsContext } from './state.ts';
import type { CommentWrites } from './writes.ts';

/** Writing a new comment on the selected passage. */
export interface Composing {
  /** Starts a comment on the selection; false when nothing is selected. */
  start(): boolean;
  send(): Promise<void>;
  /**
   * Drops the comment being written. A passage already marked for a thread
   * the host never stored loses its mark. `refocus` puts the cursor back in
   * the page, for Cancel and Escape.
   */
  cancel(refocus?: boolean): void;
}

export function createComposing(
  ctx: CommentsContext,
  writes: Pick<CommentWrites, 'write'>,
  newId: () => string,
): Composing {
  function start(): boolean {
    const current = ctx.editor();
    if (!current || !ctx.pageId) return false;
    if (ctx.composer && !ctx.composer.marked) cancelComment(current);
    const begun = beginComment(current);
    if (!begun) {
      ctx.composer = undefined;
      return false;
    }
    ctx.composer = {
      id: newId(),
      quote: begun.quote,
      marked: false,
      draft: '',
      sending: false,
    };
    return true;
  }

  async function send(): Promise<void> {
    const state = ctx.composer;
    const current = ctx.editor();
    const id = ctx.pageId;
    if (!state || !current || !id || state.sending) return;
    const text = state.draft.trim();
    if (!text) return;
    if (!state.marked) {
      if (!commitComment(current, state.id)) {
        ctx.composer = undefined;
        ctx.redraw(true);
        ctx.onError(new Error('That passage is no longer on the page.'));
        return;
      }
      state.marked = true;
    }
    state.sending = true;
    ctx.redraw(true);
    const sent = await writes.write(
      state.id,
      () =>
        ctx.api.call('comments.create', {
          pageId: id,
          id: state.id,
          quote: state.quote,
          body: text,
        }),
      true,
    );
    state.sending = false;
    if (ctx.composer !== state) return;
    if (sent) {
      ctx.composer = undefined;
      ctx.active = state.id;
      ctx.highlight();
    }
    ctx.redraw(true);
  }

  function cancel(refocus = true): void {
    const state = ctx.composer;
    if (!state) return;
    ctx.composer = undefined;
    const current = ctx.editor();
    if (current && !state.marked) cancelComment(current);
    else if (current && state.marked) removeComment(current, state.id);
    const hadFocus = ctx.root.contains(document.activeElement);
    ctx.redraw(true);
    if (refocus && hadFocus) current?.commands.focus();
  }

  return { start, send, cancel };
}
