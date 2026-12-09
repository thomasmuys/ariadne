import type { CommentAuthor, CommentThread } from '@ariadne/contracts';
import {
  beginComment,
  cancelComment,
  commentRange,
  commitComment,
  removeComment,
  revealComment,
  setCommentThreads,
  type Editor,
} from '@ariadne/editor';
import type { AriadneBridge } from '../ipc.ts';

export interface CommentsPanelOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call'>;
  /** The open page's editor, if a page is open. */
  editor: () => Editor | undefined;
  /** Called when the panel opens or closes, and when the open count changes. */
  onChange: (state: { visible: boolean; open: number }) => void;
  onError: (error: unknown) => void;
  newId?: () => string;
}

const AUTHORS: Record<CommentAuthor, string> = {
  user: 'You',
  ai: 'AI',
  agent: 'Agent',
};

function when(iso: string): string {
  const date = new Date(iso);
  const today = new Date().toDateString() === date.toDateString();
  return today
    ? date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** A comment being written for a new thread. */
interface Composer {
  id: string;
  quote: string;
  /** The passage carries the thread's mark already. */
  marked: boolean;
  draft: string;
  sending: boolean;
}

/** The text of a thread's passage now, or undefined when it is gone. */
function passageNow(editor: Editor | undefined, id: string) {
  const range = editor && commentRange(editor, id);
  if (!editor || !range) return undefined;
  return editor.state.doc
    .textBetween(range.from, range.to, ' ', ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The comments side panel of the open page: a new comment on the selected
 * passage, the open threads in page order with replies and Resolve, and the
 * resolved ones folded away. Comments are shown as text, never as HTML.
 */
export function createCommentsPanel(options: CommentsPanelOptions) {
  const { root, api, editor, onChange, onError } = options;
  const newId = options.newId ?? (() => crypto.randomUUID());

  let pageId: string | undefined;
  let threads: CommentThread[] = [];
  let loaded = false;
  /** Bumped by every load and write, so an older answer never lands last. */
  let sequence = 0;
  let active: string | null = null;
  let composer: Composer | undefined;
  let showResolved = false;
  /** Replies typed but not sent, by thread. They survive redraws. */
  const drafts = new Map<string, string>();
  /** Threads with a write on its way, so their buttons wait. */
  const busy = new Set<string>();
  /** A redraw waits while the user types or presses in the panel. */
  let pointerDown = false;
  let redrawWaiting = false;

  root.replaceChildren();
  const header = document.createElement('header');
  const heading = document.createElement('h2');
  heading.textContent = 'Comments';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'comments-close';
  close.textContent = '×';
  close.setAttribute('aria-label', 'Close comments');
  close.addEventListener('click', () => hide());
  header.append(heading, close);
  const body = document.createElement('div');
  body.className = 'comments-body';
  /** Tells screen readers about comments that arrive from elsewhere. */
  const live = document.createElement('p');
  live.className = 'visually-hidden';
  live.setAttribute('role', 'status');
  root.append(header, live, body);
  /** Comment ids already shown for this page; undefined before its first load. */
  let seen: Set<string> | undefined;
  const announce = () => {
    const all = threads.flatMap((t) => t.comments);
    const fresh = seen
      ? all.filter((c) => !seen!.has(c.id) && c.author !== 'user')
      : [];
    seen = new Set(all.map((c) => c.id));
    const last = fresh.at(-1);
    if (last) {
      live.textContent = `New comment from ${AUTHORS[last.author]}: ${last.body.slice(0, 120)}`;
    }
  };

  const visible = () => !root.hidden;
  const openCount = () => threads.filter((t) => !t.resolvedAt).length;
  const notify = () => onChange({ visible: visible(), open: openCount() });

  /** Highlights the open threads' passages in the editor. */
  const highlight = () => {
    const current = editor();
    if (!current) return;
    setCommentThreads(
      current,
      threads.filter((t) => !t.resolvedAt).map((t) => t.id),
      visible() ? active : null,
    );
  };

  const typing = () => {
    const focused = document.activeElement;
    return (
      !!focused &&
      root.contains(focused) &&
      focused instanceof HTMLTextAreaElement
    );
  };

  /** Redraws now, or once the user is done typing or pressing. */
  const redraw = (force = false) => {
    if (!force && (pointerDown || typing())) {
      redrawWaiting = true;
      return;
    }
    redrawWaiting = false;
    render();
  };

  root.addEventListener('pointerdown', () => (pointerDown = true));
  document.addEventListener(
    'pointerup',
    () => {
      if (!pointerDown) return;
      pointerDown = false;
      // After the click that ends the press has run.
      setTimeout(() => {
        if (redrawWaiting) redraw();
      }, 0);
    },
    true,
  );
  root.addEventListener('focusout', (event) => {
    const next = event.relatedTarget as Node | null;
    if (next && root.contains(next)) return;
    setTimeout(() => {
      if (redrawWaiting) redraw();
    }, 0);
  });

  /** Puts a thread from the host in place of the one shown. */
  const merge = (thread: CommentThread) => {
    const at = threads.findIndex((t) => t.id === thread.id);
    if (at === -1) threads = [...threads, thread];
    else threads = threads.map((t) => (t.id === thread.id ? thread : t));
  };

  async function load(): Promise<void> {
    const id = pageId;
    if (!id) return;
    const mine = ++sequence;
    const list = await api.call('comments.list', { pageId: id });
    if (mine !== sequence || pageId !== id) return;
    threads = list;
    loaded = true;
    announce();
    if (active && !threads.some((t) => t.id === active && !t.resolvedAt)) {
      active = null;
    }
    highlight();
    notify();
    redraw();
  }

  /** Sends a change to one thread and shows its answer. */
  async function write(
    threadId: string,
    send: () => Promise<CommentThread>,
    force = false,
  ): Promise<boolean> {
    const id = pageId;
    const mine = ++sequence;
    busy.add(threadId);
    // Waits while another reply is being typed, unless it is the composer's.
    redraw(force);
    try {
      const thread = await send();
      if (pageId !== id) return true;
      if (mine === sequence) merge(thread);
      return true;
    } catch (error) {
      onError(error);
      return false;
    } finally {
      busy.delete(threadId);
      if (pageId === id) {
        highlight();
        notify();
        redraw(force);
        // A later load may have been dropped by this write's number.
        if (mine !== sequence) void load().catch(onError);
      }
    }
  }

  function render(): void {
    // Keep focus on the same control across the redraw.
    const focused = document.activeElement;
    const focusKey =
      focused instanceof HTMLElement && root.contains(focused)
        ? focused.dataset.focus
        : undefined;
    const current = editor();
    const nodes: HTMLElement[] = [];
    if (composer) nodes.push(renderComposer(composer));
    const open = threads.filter((t) => !t.resolvedAt);
    const resolved = threads.filter((t) => t.resolvedAt);
    // Page order; threads whose passage is gone come last.
    const placed = open.map((thread) => ({
      thread,
      at: current ? commentRange(current, thread.id)?.from : undefined,
    }));
    placed.sort(
      (a, b) =>
        (a.at ?? Number.MAX_SAFE_INTEGER) - (b.at ?? Number.MAX_SAFE_INTEGER),
    );
    if (open.length === 0 && !composer) {
      const empty = document.createElement('p');
      empty.className = 'comments-empty';
      empty.textContent = loaded
        ? 'No open comments. Select text and choose Comment (Ctrl+Alt+M).'
        : 'Loading…';
      nodes.push(empty);
    }
    if (placed.length > 0) {
      const list = document.createElement('ul');
      list.className = 'comment-threads';
      list.append(...placed.map(({ thread }) => renderThread(thread)));
      nodes.push(list);
    }
    if (resolved.length > 0) {
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'comments-resolved-toggle';
      toggle.setAttribute('aria-expanded', String(showResolved));
      toggle.textContent = `Resolved (${resolved.length})`;
      toggle.dataset.focus = 'resolved';
      toggle.addEventListener('click', () => {
        showResolved = !showResolved;
        redraw(true);
      });
      nodes.push(toggle);
      if (showResolved) {
        const list = document.createElement('ul');
        list.className = 'comment-threads is-resolved';
        list.append(...resolved.map((thread) => renderThread(thread)));
        nodes.push(list);
      }
    }
    body.replaceChildren(...nodes);
    if (focusKey) {
      body
        .querySelector<HTMLElement>(`[data-focus="${CSS.escape(focusKey)}"]`)
        ?.focus();
    }
  }

  function renderComposer(state: Composer): HTMLElement {
    const form = document.createElement('form');
    form.className = 'comment-composer';
    form.setAttribute('aria-label', 'New comment');
    const quote = document.createElement('blockquote');
    quote.textContent = state.quote;
    const input = document.createElement('textarea');
    input.rows = 3;
    input.placeholder = 'Add a comment…';
    input.setAttribute('aria-label', 'Comment');
    input.dataset.focus = 'composer';
    input.value = state.draft;
    input.addEventListener('input', () => (state.draft = input.value));
    const row = document.createElement('div');
    row.className = 'comment-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => cancelComposer());
    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.textContent = 'Comment';
    submit.setAttribute('aria-disabled', String(state.sending));
    row.append(cancel, submit);
    form.append(quote, input, row);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void sendComposer();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        void sendComposer();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        cancelComposer();
      }
    });
    return form;
  }

  function renderThread(thread: CommentThread): HTMLElement {
    const item = document.createElement('li');
    item.className = 'comment-thread';
    item.dataset.thread = thread.id;
    if (thread.id === active) item.classList.add('is-active');
    const passage = document.createElement('blockquote');
    const now = passageNow(editor(), thread.id);
    if (now === undefined) {
      passage.textContent = thread.quote;
      passage.classList.add('is-gone');
      passage.title = 'This passage is no longer on the page';
    } else {
      // A button, so the keyboard can show the passage too.
      const show = document.createElement('button');
      show.type = 'button';
      show.className = 'comment-show';
      show.textContent = now;
      show.title = 'Show in the page';
      show.dataset.focus = `${thread.id}:show`;
      show.addEventListener('click', () => select(thread.id, true));
      passage.append(show);
    }
    item.append(passage);
    const list = document.createElement('ol');
    list.className = 'comments';
    for (const comment of thread.comments) {
      const entry = document.createElement('li');
      const meta = document.createElement('div');
      meta.className = 'comment-meta';
      const author = document.createElement('strong');
      author.textContent = AUTHORS[comment.author];
      const time = document.createElement('time');
      time.dateTime = comment.createdAt;
      time.textContent = when(comment.createdAt);
      meta.append(author, time);
      const text = document.createElement('p');
      text.textContent = comment.body;
      entry.append(meta, text);
      list.append(entry);
    }
    item.append(list);

    const pending = busy.has(thread.id);
    const actions = document.createElement('div');
    actions.className = 'comment-actions';
    if (!thread.resolvedAt) {
      const reply = document.createElement('textarea');
      reply.rows = 1;
      reply.placeholder = 'Reply…';
      const about = (now ?? thread.quote).slice(0, 40);
      reply.setAttribute('aria-label', `Reply to the comment on “${about}”`);
      reply.dataset.focus = `${thread.id}:reply`;
      reply.value = drafts.get(thread.id) ?? '';
      reply.addEventListener('input', () => {
        if (reply.value) drafts.set(thread.id, reply.value);
        else drafts.delete(thread.id);
      });
      reply.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          void sendReply(thread.id);
        }
      });
      item.append(reply);
      const send = document.createElement('button');
      send.type = 'button';
      send.textContent = 'Reply';
      send.dataset.focus = `${thread.id}:send`;
      // Not `disabled`: that would drop focus while the reply is sent.
      send.setAttribute('aria-disabled', String(pending));
      send.addEventListener('click', () => void sendReply(thread.id));
      actions.append(send);
    }
    const resolve = document.createElement('button');
    resolve.type = 'button';
    resolve.textContent = thread.resolvedAt ? 'Reopen' : 'Resolve';
    resolve.dataset.focus = `${thread.id}:resolve`;
    resolve.setAttribute('aria-disabled', String(pending));
    resolve.addEventListener('click', () => {
      if (busy.has(thread.id)) return;
      const resolved = !thread.resolvedAt;
      if (resolved && active === thread.id) active = null;
      void write(thread.id, () =>
        api.call('comments.resolve', { threadId: thread.id, resolved }),
      );
    });
    actions.append(resolve);
    item.append(actions);

    // Choosing a thread shows its passage.
    item.addEventListener('click', (event) => {
      const target = event.target as Element;
      if (target.closest('button, textarea')) return;
      select(thread.id, true);
    });
    return item;
  }

  async function sendReply(threadId: string): Promise<void> {
    const text = (drafts.get(threadId) ?? '').trim();
    if (!text || busy.has(threadId)) return;
    const sent = await write(threadId, () =>
      api.call('comments.reply', { threadId, body: text }),
    );
    // Keep anything typed after sending.
    if (sent && drafts.get(threadId)?.trim() === text) {
      drafts.delete(threadId);
      const field = root.querySelector<HTMLTextAreaElement>(
        `li[data-thread="${threadId}"] textarea`,
      );
      if (field) field.value = '';
    }
  }

  async function sendComposer(): Promise<void> {
    const state = composer;
    const current = editor();
    const id = pageId;
    if (!state || !current || !id || state.sending) return;
    const text = state.draft.trim();
    if (!text) return;
    if (!state.marked) {
      if (!commitComment(current, state.id)) {
        composer = undefined;
        redraw(true);
        onError(new Error('That passage is no longer on the page.'));
        return;
      }
      state.marked = true;
    }
    state.sending = true;
    redraw(true);
    const sent = await write(
      state.id,
      () =>
        api.call('comments.create', {
          pageId: id,
          id: state.id,
          quote: state.quote,
          body: text,
        }),
      true,
    );
    state.sending = false;
    if (composer !== state) return;
    if (sent) {
      composer = undefined;
      active = state.id;
      highlight();
    }
    redraw(true);
  }

  /**
   * Drops the comment being written. A passage already marked for a thread
   * the host never stored loses its mark. `refocus` puts the cursor back in
   * the page, for Cancel and Escape.
   */
  function cancelComposer(refocus = true): void {
    const state = composer;
    if (!state) return;
    composer = undefined;
    const current = editor();
    if (current && !state.marked) cancelComment(current);
    else if (current && state.marked) removeComment(current, state.id);
    const hadFocus = root.contains(document.activeElement);
    redraw(true);
    if (refocus && hadFocus) current?.commands.focus();
  }

  /** Marks a thread as the one being looked at, and shows it. */
  function select(threadId: string | null, reveal = false): void {
    active = threadId;
    highlight();
    for (const item of root.querySelectorAll<HTMLElement>('li[data-thread]')) {
      item.classList.toggle('is-active', item.dataset.thread === threadId);
    }
    const current = editor();
    if (reveal && threadId && current) revealComment(current, threadId);
  }

  function show(): void {
    if (visible()) return;
    root.hidden = false;
    highlight();
    notify();
    redraw(true);
  }

  function hide(): void {
    if (!visible()) return;
    // A comment with text waits for the panel to open again.
    if (!composer?.draft.trim()) cancelComposer(false);
    else if (root.contains(document.activeElement)) {
      (document.activeElement as HTMLElement).blur();
    }
    root.hidden = true;
    active = null;
    highlight();
    notify();
  }

  let passageTimer: ReturnType<typeof setTimeout> | undefined;
  let lastPassages = '';
  const passagesKey = () =>
    threads
      .filter((t) => !t.resolvedAt)
      .map((t) => {
        const current = editor();
        const range = current && commentRange(current, t.id);
        return `${t.id}:${range?.from ?? '-'}:${passageNow(current, t.id) ?? ''}`;
      })
      .join('|');

  return {
    get visible() {
      return visible();
    },
    get openCount() {
      return openCount();
    },
    toggle(): void {
      if (visible()) hide();
      else show();
    },
    show,
    hide,
    /**
     * Follows the page that is open now, or none. Drops what was being
     * written for the last one.
     */
    setPage(id: string | undefined): void {
      if (id === pageId) return;
      composer = undefined;
      pageId = id;
      threads = [];
      loaded = false;
      active = null;
      // Reply drafts stay: thread ids are unique, so they wait for their page.
      busy.clear();
      seen = undefined;
      showResolved = false;
      sequence += 1;
      notify();
      redraw(true);
      if (id) void load().catch(onError);
    },
    /** Loads the threads again, after a change elsewhere. */
    refresh(id: string): void {
      if (id === pageId) void load().catch(onError);
    },
    /**
     * Starts a comment on the selected text. False when nothing is
     * selected or no page is open.
     */
    startComment(): boolean {
      const current = editor();
      if (!current || !pageId) return false;
      if (composer && !composer.marked) cancelComment(current);
      const begun = beginComment(current);
      if (!begun) {
        composer = undefined;
        return false;
      }
      composer = {
        id: newId(),
        quote: begun.quote,
        marked: false,
        draft: '',
        sending: false,
      };
      active = null;
      root.hidden = false;
      highlight();
      notify();
      redraw(true);
      root
        .querySelector<HTMLTextAreaElement>('.comment-composer textarea')
        ?.focus();
      return true;
    },
    /** Shows these threads, after a click on their passage. */
    showThreads(ids: string[]): void {
      const first = ids.find((id) => threads.some((t) => t.id === id));
      if (!first) return;
      show();
      select(first);
      root
        .querySelector<HTMLElement>(`li[data-thread="${first}"]`)
        ?.scrollIntoView({ block: 'nearest' });
    },
    /** The page's text changed: passages may have moved or gone. */
    passagesChanged(): void {
      clearTimeout(passageTimer);
      passageTimer = setTimeout(() => {
        if (!visible()) return;
        const key = passagesKey();
        if (key === lastPassages) return;
        lastPassages = key;
        redraw();
      }, 250);
    },
    /** Puts the highlights back on a new editor for the same page. */
    highlight,
  };
}
