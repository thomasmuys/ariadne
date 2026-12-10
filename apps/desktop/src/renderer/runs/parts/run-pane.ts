import type { AgentRun, RunEvent, RunFile } from '@ariadne/contracts';
import { RunEvents } from '../state/run-events.ts';
import { speakerOf } from '../state/run-text.ts';
import type { RunsContext } from './context.ts';
import { el } from '../../dom.ts';
import { followEnd } from './follow-end.ts';
import { createPermissionRequests } from './permission-requests.ts';
import { createReplyForm } from './reply-form.ts';
import { createReviewPane } from './review-pane.ts';
import { createRunHeader } from './run-header.ts';
import { createRunStream, type RunPage } from './run-stream.ts';
import { createChangedFiles, createTimeline } from './timeline.ts';

export interface RunPane {
  readonly element: HTMLElement;
  /** Forgets the run shown: its events, requests and changes. */
  reset(): void;
  /** Shows the selected run and loads its events. */
  open(): void;
  /** Redraws the run shown. */
  render(run: AgentRun): void;
  /** Events and files the host pushed for the run shown. */
  pushed(events: readonly RunEvent[], files: readonly RunFile[]): void;
  /** Loads events after the last one shown, a page at a time. */
  catchUp(): Promise<void>;
  /** The view is left: drop loads on their way. */
  cancel(): void;
  /** Keeps what is typed for the run shown, before another one shows. */
  saveDraft(): void;
  focusReply(): void;
  /** Follows the end again, as when the view opens. */
  follow(): void;
  setConnected(): void;
}

interface RunPaneOptions {
  context: RunsContext;
  /** The run list changed. */
  listChanged(): void;
  openTask?: ((id: string) => void) | undefined;
  taskOf?:
    ((id: string) => { key: string; title: string } | undefined) | undefined;
  openUrl?: ((url: string) => void) | undefined;
}

/**
 * The run shown: its messages, tool calls and changed files as they stream
 * in, the permission requests it waits on, its changes for review and the
 * reply box. Made once, so streaming never replaces what the user is typing
 * in or pressing.
 */
export function createRunPane({
  context,
  listChanged,
  openTask,
  taskOf,
  openUrl,
}: RunPaneOptions): RunPane {
  const { list } = context;
  const header = createRunHeader({ context, openTask, taskOf, runChanged });
  const runError = el('p', { className: 'run-error' });
  runError.setAttribute('role', 'status');
  const timeline = createTimeline(speakerFor(context));
  const reply = createReplyForm({ context, runChanged });
  const requests = createPermissionRequests({
    context,
    fallbackFocus: () => reply.input,
  });
  const files = createChangedFiles();
  const scroller = el(
    'div',
    { className: 'run-scroll' },
    runError,
    timeline.element,
    requests.element,
    files.element,
  );
  const review = createReviewPane({
    context,
    conversation: scroller,
    openUrl,
    runChanged,
  });
  const element = el(
    'article',
    { className: 'run' },
    header.element,
    review.tabs,
    review.element,
    scroller,
    reply.element,
  );
  let events = new RunEvents();
  const stream = createRunStream({
    context,
    after: () => events.last,
    take,
    add,
  });

  const end = followEnd(scroller);
  const { scrollToEnd } = end;

  function add(incoming: readonly RunEvent[]): void {
    for (const event of events.take(incoming)) timeline.append(event);
    // Appending fires no scroll event, so whether the user follows the end
    // is still what it was before.
    scrollToEnd();
  }

  /** Takes files the run touched; true when the list changed. */
  function takeFiles(touched: readonly RunFile[]): boolean {
    if (!events.takeFiles(touched)) return false;
    files.show(events.files);
    return true;
  }

  function take(id: string, page: RunPage): void {
    if (list.put(page.run)) listChanged();
    add(page.events);
    takeFiles(page.files);
    render(list.get(id) ?? page.run);
    scrollToEnd();
  }

  function render(run: AgentRun): void {
    header.render(run);
    runError.textContent = run.error ?? '';
    runError.hidden = !run.error;
    reply.render(run);
    if (requests.render(run)) scrollToEnd();
    review.render(run);
  }

  function runChanged(run: AgentRun): void {
    if (list.put(run)) listChanged();
    if (context.selected === run.id) render(list.get(run.id) ?? run);
  }

  return {
    element,
    reset() {
      stream.reset();
      events = new RunEvents();
      timeline.clear();
      requests.clear();
      files.show([]);
      review.reset();
    },
    open() {
      const id = context.selected;
      if (id === undefined) return;
      reply.open(id);
      const run = list.get(id);
      if (run) render(run);
      else header.loading();
      stream.open(() => {
        if (!list.get(context.selected ?? '')) header.failed();
      });
    },
    render,
    pushed(incoming, touched) {
      stream.pushed(incoming);
      if (takeFiles(touched)) scrollToEnd();
    },
    catchUp: stream.catchUp,
    cancel() {
      stream.reset();
      review.cancel();
    },
    saveDraft: reply.saveDraft,
    focusReply: () => reply.input.focus(),
    follow: end.follow,
    setConnected() {
      if (!context.connected) stream.markStale();
      reply.setConnected();
      header.setConnected();
      review.setConnected();
    },
  };
}

/** Who speaks in the shown run: Claude or Codex. */
function speakerFor(context: RunsContext): () => string {
  return () => speakerOf(context.list.get(context.selected ?? ''));
}
