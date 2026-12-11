import type { CommentThread } from '@ariadne/contracts';
import { newestFromOthers, withThread } from './arrange.ts';
import { AUTHORS, type CommentsContext } from './state.ts';

/** Loading the open page's threads and sending changes to them. */
export interface CommentWrites {
  load(): Promise<void>;
  /**
   * Sends a change to one thread and shows its answer; true once stored.
   * `force` redraws even while a reply is typed (the composer's own send).
   */
  write(
    threadId: string,
    send: () => Promise<CommentThread>,
    force?: boolean,
  ): Promise<boolean>;
  reply(threadId: string): Promise<void>;
  toggleResolved(thread: CommentThread): void;
  /** Forgets which comments were shown, for another page. */
  forgetSeen(): void;
}

/** `live` tells screen readers about comments that arrive from elsewhere. */
export function createCommentWrites(
  ctx: CommentsContext,
  live: HTMLElement,
): CommentWrites {
  /** Comment ids already shown for this page; undefined before its first load. */
  let seen: Set<string> | undefined;
  const announce = () => {
    const found = newestFromOthers(ctx.threads, seen);
    seen = found.seen;
    const { newest } = found;
    if (newest) {
      live.textContent = `New comment from ${AUTHORS[newest.author]}: ${newest.body.slice(0, 120)}`;
    }
  };

  async function load(): Promise<void> {
    const id = ctx.pageId;
    if (!id) return;
    const mine = ctx.answers.ask();
    const list = await ctx.api.call('comments.list', { pageId: id });
    if (mine.stale() || ctx.pageId !== id) return;
    ctx.threads = list;
    ctx.loaded = true;
    announce();
    const active = ctx.active;
    if (active && !ctx.threads.some((t) => t.id === active && !t.resolvedAt)) {
      ctx.active = null;
    }
    ctx.highlight();
    ctx.notify();
    ctx.redraw();
  }

  async function write(
    threadId: string,
    send: () => Promise<CommentThread>,
    force = false,
  ): Promise<boolean> {
    const id = ctx.pageId;
    const mine = ctx.answers.ask();
    ctx.busy.add(threadId);
    // Waits while another reply is being typed, unless it is the composer's.
    ctx.redraw(force);
    try {
      const thread = await send();
      if (ctx.pageId !== id) return true;
      if (!mine.stale()) ctx.threads = withThread(ctx.threads, thread);
      return true;
    } catch (error) {
      ctx.onError(error);
      return false;
    } finally {
      ctx.busy.delete(threadId);
      if (ctx.pageId === id) {
        ctx.highlight();
        ctx.notify();
        ctx.redraw(force);
        // A later load may have been dropped by this write's number.
        if (mine.stale()) void load().catch(ctx.onError);
      }
    }
  }

  async function reply(threadId: string): Promise<void> {
    const text = (ctx.drafts.get(threadId) ?? '').trim();
    if (!text || ctx.busy.has(threadId)) return;
    const sent = await write(threadId, () =>
      ctx.api.call('comments.reply', { threadId, body: text }),
    );
    // Keep anything typed after sending.
    if (sent && ctx.drafts.get(threadId)?.trim() === text) {
      ctx.drafts.delete(threadId);
      const field = ctx.root.querySelector<HTMLTextAreaElement>(
        `li[data-thread="${threadId}"] textarea`,
      );
      if (field) field.value = '';
    }
  }

  function toggleResolved(thread: CommentThread): void {
    if (ctx.busy.has(thread.id)) return;
    const resolved = !thread.resolvedAt;
    if (resolved && ctx.active === thread.id) ctx.active = null;
    void write(thread.id, () =>
      ctx.api.call('comments.resolve', { threadId: thread.id, resolved }),
    );
  }

  return {
    load,
    write,
    reply,
    toggleResolved,
    forgetSeen: () => (seen = undefined),
  };
}
