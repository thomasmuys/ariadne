import type { AgentRun, RunEvent, RunFile } from '@ariadne/contracts';
import { RunEvents } from '../state/run-events.ts';
import { speakerOf } from '../state/run-text.ts';
import type { RunsContext } from './context.ts';
import { el } from '../../dom.ts';
import { followEnd } from './follow-end.ts';
import { createPermissionRequests } from './permission-requests.ts';
import { createReplyForm } from './reply-form.ts';
import { createReviewPane } from './review-pane.ts';
import { createRunComments } from './run-comments.ts';
import { createRunHeader } from './run-header.ts';
import type { RunTold, RunToldLinks } from './run-told.ts';
import { createRunStream, type RunPage, type RunStream } from './run-stream.ts';
import {
  createChangedFiles,
  createTimeline,
  type Timeline,
} from './timeline.ts';
import { createPlanTasks, type PlanTaskLinks } from '../plan/plan-tasks.ts';
import { createRunNotes } from '../../project-memory/run-notes.ts';

/** How near the first event shown the user scrolls before older ones load. */
const OLDER_MARGIN_PX = 1000;

export interface RunPane {
  readonly element: HTMLElement;
  /** Forgets the run shown: its events, requests and changes. */
  reset(): void;
  /** Shows the selected run and loads its events. */
  open(): void;
  /** Redraws the run shown. */
  render(run: AgentRun): void;
  /** Redraws the run shown from the list, if the view knows it. */
  renderShown(): void;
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
  /** Another window, or this one, changed a run's review comments. */
  commentsChanged(runId: string): void;
  setConnected(): void;
  /** Dialogs the pane opens, for the view to place. */
  readonly dialogs: readonly HTMLElement[];
  /** Opens Make tasks for the run shown; false when it has no plan. */
  makeTasks(): boolean;
  /** Tasks changed in the window: the tasks made from the run follow. */
  tasksChanged(): void;
  /** What it was told for the run shown, for Ctrl+K. */
  readonly told: RunTold | undefined;
}

interface RunPaneOptions {
  context: RunsContext;
  /** The run list changed. */
  listChanged(): void;
  openTask?: ((id: string) => void) | undefined;
  taskOf?:
    ((id: string) => { key: string; title: string } | undefined) | undefined;
  openUrl?: ((url: string) => void) | undefined;
  /** Opens Settings at `target`, such as a connection's row. */
  openSettings?: ((target: string) => void) | undefined;
  /** The window's tasks, for Make tasks; left out, the pane offers none. */
  planLinks?: PlanTaskLinks | undefined;
  /** For What it was told; left out, runs show none. */
  toldLinks?: RunToldLinks | undefined;
}

/**
 * The run shown: its messages, tool calls and changed files as they stream
 * in, the permission requests it waits on, its changes for review and the
 * reply box. Made once, so streaming never replaces what the user is typing
 * in or pressing.
 */
export function createRunPane(options: RunPaneOptions): RunPane {
  const { context, listChanged, openUrl } = options;
  const { list } = context;
  const header = createRunHeader({ ...options, runChanged });
  const comments = createRunComments(context);
  const reply = createReplyForm({ context, runChanged, comments });
  const { runError, timeline, plan, requests, files, scroller, end, notes } =
    conversation(context, reply, options.planLinks);
  const review = createReviewPane({
    context,
    conversation: scroller,
    openUrl,
    runChanged,
    comments,
    sendReview: reply.send,
  });
  const element = el('article', { className: 'run' }, header.element);
  element.append(review.tabs, review.element, scroller, reply.element);
  let events = new RunEvents();
  const stream = createRunStream({
    context,
    after: () => events.last,
    before: () => events.first,
    take,
    takeOlder(page) {
      const older = events.takeOlder(page.events);
      keepInPlace(scroller, () => timeline.prepend(older));
      nearStart();
    },
    add,
  });

  const nearStart = loadOlderNearStart(scroller, stream, context.onError);

  function add(incoming: readonly RunEvent[]): void {
    timeline.append(events.take(incoming));
    // Appending fires no scroll event, so whether the user follows the end
    // is still what it was before.
    end.scrollToEnd();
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
    end.scrollToEnd();
    nearStart();
  }

  function render(run: AgentRun): void {
    // Where Remember in project saves text selected in its replies.
    element.dataset['projectId'] = run.projectId ?? '';
    header.render(run);
    runError.textContent = run.error ?? '';
    runError.hidden = !run.error;
    reply.render(run);
    if (requests.render(run)) end.scrollToEnd();
    review.render(run);
    plan.render(run);
  }

  /** A run changed: the one shown, or the other run of its pair. */
  function runChanged(run: AgentRun): void {
    if (list.put(run)) listChanged();
    renderShown();
  }

  /** Redraws the run shown, as when the other run of its pair changed. */
  function renderShown(): void {
    const shown = context.selected ? list.get(context.selected) : undefined;
    if (shown) render(shown);
  }

  return {
    element,
    reset() {
      stream.reset();
      // Another run opens at its end.
      end.follow();
      events = new RunEvents();
      timeline.clear();
      requests.clear();
      files.show([]);
      review.reset();
      plan.reset();
    },
    open() {
      const id = context.selected;
      if (id === undefined) return;
      reply.open(id);
      notes.open(id);
      const run = list.get(id);
      if (run) render(run);
      else header.loading();
      stream.open(() => {
        if (!list.get(context.selected ?? '')) header.failed();
      });
    },
    render,
    renderShown,
    pushed(incoming, touched) {
      stream.pushed(incoming);
      if (takeFiles(touched)) end.scrollToEnd();
    },
    catchUp: stream.catchUp,
    cancel() {
      stream.reset();
      review.cancel();
      plan.reset();
      notes.close();
    },
    saveDraft: reply.saveDraft,
    focusReply: () => reply.input.focus(),
    follow: end.follow,
    commentsChanged: comments.heard,
    setConnected() {
      if (!context.connected) stream.markStale();
      reply.setConnected();
      header.setConnected();
      review.setConnected();
    },
    dialogs: [plan.dialog],
    makeTasks: plan.open,
    tasksChanged: plan.tasksChanged,
    told: header.told,
  };
}

/** Runs `change`, which adds rows above, keeping the rows in view in place. */
function keepInPlace(scroller: HTMLElement, change: () => void): void {
  const { scrollTop, scrollHeight } = scroller;
  // The browser's own anchoring would move them a second time.
  scroller.style.overflowAnchor = 'none';
  change();
  scroller.scrollTop = scrollTop + scroller.scrollHeight - scrollHeight;
  scroller.style.overflowAnchor = '';
}

/**
 * Loads older events whenever the user scrolls near the first ones shown;
 * the function returned checks again, as after a page shows.
 */
function loadOlderNearStart(
  scroller: HTMLElement,
  stream: RunStream,
  onError: (error: unknown) => void,
): () => void {
  const check = () => {
    if (scroller.scrollTop < OLDER_MARGIN_PX)
      void stream.loadOlder().catch(onError);
  };
  scroller.addEventListener('scroll', check, { passive: true });
  return check;
}

/**
 * The run's conversation: its error, timeline (with the notes its agent
 * saved), requests, files and plan.
 * The plan hears every event the timeline shows.
 */
function conversation(
  context: RunsContext,
  reply: { readonly input: HTMLElement },
  links: PlanTaskLinks | undefined,
) {
  const notes = createRunNotes(context);
  const runError = el('p', { className: 'run-error' });
  runError.setAttribute('role', 'status');
  const timeline = createTimeline(speakerFor(context), notes);
  const requests = createPermissionRequests({
    context,
    fallbackFocus: () => reply.input,
  });
  const files = createChangedFiles();
  const plan = createPlanTasks({ context, links });
  const scroller = el(
    'div',
    { className: 'run-scroll' },
    runError,
    timeline.element,
    requests.element,
    files.element,
    plan.element,
  );
  const end = followEnd(scroller);
  const shown: Timeline = {
    element: timeline.element,
    append(events) {
      timeline.append(events);
      plan.heard(events);
    },
    prepend: (events) => timeline.prepend(events),
    clear() {
      timeline.clear();
      notes.close();
    },
  };
  return {
    runError,
    timeline: shown,
    plan,
    requests,
    files,
    scroller,
    end,
    notes,
  };
}

/** Who speaks in the shown run: Claude or Codex. */
function speakerFor(context: RunsContext): () => string {
  return () => speakerOf(context.list.get(context.selected ?? ''));
}
