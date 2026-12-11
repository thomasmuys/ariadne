import type { CommentThread } from '@ariadne/contracts';
import { button, el, keepingFocus } from '../../dom.ts';
import { inPageOrder } from './arrange.ts';
import { renderComposer, type ComposerActions } from './composer-form.ts';
import { passageStart } from './passage.ts';
import type { CommentsContext } from './state.ts';
import { renderThread, type ThreadActions } from './thread-item.ts';

/**
 * Draws the panel's body: the new comment, the open threads in page order
 * and the resolved ones behind a toggle. Focus stays on the same control.
 */
export function renderBody(
  ctx: CommentsContext,
  body: HTMLElement,
  actions: ComposerActions & ThreadActions,
): void {
  keepingFocus(body, () => body.replaceChildren(...bodyNodes(ctx, actions)));
}

function bodyNodes(
  ctx: CommentsContext,
  actions: ComposerActions & ThreadActions,
): HTMLElement[] {
  const nodes: HTMLElement[] = [];
  if (ctx.composer) nodes.push(renderComposer(ctx.composer, actions));
  const editor = ctx.editor();
  const open = inPageOrder(ctx.threads, (id) => passageStart(editor, id));
  const resolved = ctx.threads.filter((t) => t.resolvedAt);
  if (open.length === 0 && !ctx.composer) {
    nodes.push(
      el('p', {
        className: 'comments-empty',
        textContent: ctx.loaded
          ? 'No open comments. Select text and choose Comment (Ctrl+Alt+M).'
          : 'Loading…',
      }),
    );
  }
  if (open.length > 0) nodes.push(threadList(ctx, open, actions));
  if (resolved.length > 0) {
    const toggle = button(`Resolved (${resolved.length})`, () => {
      ctx.showResolved = !ctx.showResolved;
      ctx.redraw(true);
    });
    toggle.className = 'comments-resolved-toggle';
    toggle.setAttribute('aria-expanded', String(ctx.showResolved));
    toggle.dataset.focusKey = 'resolved';
    nodes.push(toggle);
    if (ctx.showResolved) {
      const list = threadList(ctx, resolved, actions);
      list.classList.add('is-resolved');
      nodes.push(list);
    }
  }
  return nodes;
}

function threadList(
  ctx: CommentsContext,
  threads: readonly CommentThread[],
  actions: ThreadActions,
): HTMLElement {
  const list = el('ul', { className: 'comment-threads' });
  list.append(...threads.map((thread) => renderThread(ctx, thread, actions)));
  return list;
}
