import { createPanelHead } from '../view-head.ts';
import { latestAnswer } from '../latest-answer.ts';
import { el } from '../dom.ts';
import { openThreads } from './parts/arrange.ts';
import { createComposing } from './parts/composing.ts';
import { renderBody } from './parts/panel-body.ts';
import { passagesKey } from './parts/passage.ts';
import { createRedrawGate } from './parts/redraw-gate.ts';
import { highlightThreads, selectThread } from './parts/selection.ts';
import type { CommentsContext, CommentsPanelOptions } from './parts/state.ts';

export type { CommentsPanelOptions } from './parts/state.ts';
import { createCommentSync } from './parts/sync.ts';

/**
 * The comments side panel of the open page: a new comment on the selected
 * passage, the open threads in page order with replies and Resolve, and the
 * resolved ones folded away. Comments are shown as text, never as HTML.
 */
export function createCommentsPanel(options: CommentsPanelOptions) {
  const { root, editor, onChange, onError } = options;
  const newId = options.newId ?? (() => crypto.randomUUID());

  root.replaceChildren();
  const header = createPanelHead(root, 'Comments', 'Close comments', hide);
  const body = el('div', { className: 'comments-body' });
  /** Tells screen readers about comments that arrive from elsewhere. */
  const live = el('p', { className: 'visually-hidden' });
  live.setAttribute('role', 'status');
  root.append(header.element, live, body);

  const ctx: CommentsContext = {
    root,
    api: options.api,
    editor,
    onError,
    answers: latestAnswer(),
    pageId: undefined,
    threads: [],
    loaded: false,
    active: null,
    composer: undefined,
    showResolved: false,
    drafts: new Map(),
    busy: new Set(),
    visible: () => !root.hidden,
    redraw: createRedrawGate(root, () =>
      renderBody(ctx, body, {
        send: () => void composing.send(),
        cancel: () => composing.cancel(),
        reply: (threadId) => void sync.reply(threadId),
        toggleResolved: (thread) => sync.toggleResolved(thread),
      }),
    ),
    highlight: () => highlightThreads(ctx),
    notify: () => onChange({ visible: ctx.visible(), open: openCount() }),
    select: (threadId, reveal = false) => selectThread(ctx, threadId, reveal),
  };
  const sync = createCommentSync(ctx, live);
  const composing = createComposing(ctx, sync, newId);
  const openCount = () => openThreads(ctx.threads).length;

  function show(): void {
    if (ctx.visible()) return;
    root.hidden = false;
    ctx.highlight();
    ctx.notify();
    ctx.redraw(true);
  }

  function hide(): void {
    if (!ctx.visible()) return;
    // A comment with text waits for the panel to open again.
    if (!ctx.composer?.draft.trim()) composing.cancel(false);
    else if (root.contains(document.activeElement)) {
      (document.activeElement as HTMLElement).blur();
    }
    root.hidden = true;
    ctx.active = null;
    ctx.highlight();
    ctx.notify();
  }

  return {
    get visible() {
      return ctx.visible();
    },
    get openCount() {
      return openCount();
    },
    toggle(): void {
      if (ctx.visible()) hide();
      else show();
    },
    show,
    hide,
    /**
     * Follows the page that is open now, or none. Drops what was being
     * written for the last one.
     */
    setPage(id: string | undefined): void {
      if (id === ctx.pageId) return;
      ctx.composer = undefined;
      ctx.pageId = id;
      ctx.threads = [];
      ctx.loaded = false;
      ctx.active = null;
      // Reply drafts stay: thread ids are unique, so they wait for their page.
      ctx.busy.clear();
      sync.forgetSeen();
      ctx.showResolved = false;
      ctx.answers.drop();
      ctx.notify();
      ctx.redraw(true);
      if (id) void sync.load().catch(onError);
    },
    /** Loads the threads again, after a change elsewhere. */
    refresh(id: string): void {
      if (id === ctx.pageId) void sync.load().catch(onError);
    },
    /**
     * Starts a comment on the selected text. False when nothing is
     * selected or no page is open.
     */
    startComment(): boolean {
      if (!composing.start()) return false;
      ctx.active = null;
      root.hidden = false;
      ctx.highlight();
      ctx.notify();
      ctx.redraw(true);
      root
        .querySelector<HTMLTextAreaElement>('.comment-composer textarea')
        ?.focus();
      return true;
    },
    /** Shows these threads, after a click on their passage. */
    showThreads(ids: string[]): void {
      const first = ids.find((id) => ctx.threads.some((t) => t.id === id));
      if (!first) return;
      show();
      ctx.select(first);
      root
        .querySelector<HTMLElement>(`li[data-thread="${first}"]`)
        ?.scrollIntoView({ block: 'nearest' });
    },
    passagesChanged: followPassages(ctx),
    /** Puts the highlights back on a new editor for the same page. */
    highlight: () => ctx.highlight(),
  };
}

/**
 * The page's text changed: passages may have moved or gone. Redraws once
 * typing pauses, and only when a passage did change.
 */
function followPassages(ctx: CommentsContext): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = '';
  return () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!ctx.visible()) return;
      const key = passagesKey(ctx.editor(), ctx.threads);
      if (key === last) return;
      last = key;
      ctx.redraw();
    }, 250);
  };
}
