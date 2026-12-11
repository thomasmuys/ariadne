import type { Comment, CommentThread } from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { AUTHORS, type CommentsContext } from './state.ts';
import { when } from './arrange.ts';
import { passageNow } from './passage.ts';

/** What a thread's buttons do. */
export interface ThreadActions {
  reply(threadId: string): void;
  /** Resolves an open thread, or reopens a resolved one. */
  toggleResolved(thread: CommentThread): void;
}

/** One thread: its passage, its comments, and Reply and Resolve. */
export function renderThread(
  ctx: CommentsContext,
  thread: CommentThread,
  actions: ThreadActions,
): HTMLElement {
  const item = el('li', { className: 'comment-thread' });
  item.dataset.thread = thread.id;
  if (thread.id === ctx.active) item.classList.add('is-active');
  const now = passageNow(ctx.editor(), thread.id);
  item.append(renderPassage(ctx, thread, now));
  const list = el('ol', { className: 'comments' });
  list.append(...thread.comments.map(renderComment));
  item.append(list);

  const pending = ctx.busy.has(thread.id);
  const buttons = el('div', { className: 'comment-actions' });
  if (!thread.resolvedAt) {
    item.append(renderReplyField(ctx, thread, now, actions));
    const send = button('Reply', () => actions.reply(thread.id));
    send.dataset.focusKey = `${thread.id}:send`;
    // Not `disabled`: that would drop focus while the reply is sent.
    send.setAttribute('aria-disabled', String(pending));
    buttons.append(send);
  }
  const resolve = button(thread.resolvedAt ? 'Reopen' : 'Resolve', () =>
    actions.toggleResolved(thread),
  );
  resolve.dataset.focusKey = `${thread.id}:resolve`;
  resolve.setAttribute('aria-disabled', String(pending));
  buttons.append(resolve);
  item.append(buttons);

  // Choosing a thread shows its passage.
  item.addEventListener('click', (event) => {
    const target = event.target as Element;
    if (target.closest('button, textarea')) return;
    ctx.select(thread.id, true);
  });
  return item;
}

/** The passage as it is now, or as it was when it is gone from the page. */
function renderPassage(
  ctx: CommentsContext,
  thread: CommentThread,
  now: string | undefined,
): HTMLElement {
  const passage = el('blockquote');
  if (now === undefined) {
    passage.textContent = thread.quote;
    passage.classList.add('is-gone');
    passage.title = 'This passage is no longer on the page';
    return passage;
  }
  // A button, so the keyboard can show the passage too.
  const show = button(now, () => ctx.select(thread.id, true), {
    className: 'comment-show',
    title: 'Show in the page',
  });
  show.dataset.focusKey = `${thread.id}:show`;
  passage.append(show);
  return passage;
}

function renderComment(comment: Comment): HTMLElement {
  const author = el('strong', { textContent: AUTHORS[comment.author] });
  const time = el('time', {
    dateTime: comment.createdAt,
    textContent: when(comment.createdAt),
  });
  const meta = el('div', { className: 'comment-meta' }, author, time);
  // Text, never HTML.
  return el('li', {}, meta, el('p', { textContent: comment.body }));
}

/** The reply being typed, kept in `drafts` so it survives redraws. */
function renderReplyField(
  ctx: CommentsContext,
  thread: CommentThread,
  now: string | undefined,
  actions: ThreadActions,
): HTMLTextAreaElement {
  const reply = el('textarea', {
    className: 'field',
    rows: 1,
    placeholder: 'Reply…',
    value: ctx.drafts.get(thread.id) ?? '',
  });
  const about = (now ?? thread.quote).slice(0, 40);
  reply.setAttribute('aria-label', `Reply to the comment on “${about}”`);
  reply.dataset.focusKey = `${thread.id}:reply`;
  reply.addEventListener('input', () => {
    if (reply.value) ctx.drafts.set(thread.id, reply.value);
    else ctx.drafts.delete(thread.id);
  });
  reply.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      actions.reply(thread.id);
    }
  });
  return reply;
}
