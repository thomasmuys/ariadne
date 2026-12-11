import {
  isRunLive,
  RUN_HARNESSES,
  toReview,
  type AgentRun,
} from '@ariadne/contracts';
import { speakerOf } from '../state/run-text.ts';
import type { RunsContext } from './context.ts';
import { el } from '../../dom.ts';
import type { RunComments } from './run-comments.ts';
import { didAction } from '../../tips/actions.ts';

export interface ReplyForm {
  readonly element: HTMLElement;
  readonly input: HTMLTextAreaElement;
  render(run: AgentRun): void;
  /** Puts back what the user typed for the run shown. */
  open(id: string): void;
  /** Keeps what is typed for the run shown, before another one shows. */
  saveDraft(): void;
  /** Sends what is typed, with the review's comments for a run to review. */
  send(): Promise<void>;
  setConnected(): void;
}

interface ReplyFormOptions {
  context: RunsContext;
  /** The run the host sent back for the reply. */
  runChanged(run: AgentRun): void;
  /** The shown run's review comments, which go with a reply to its work. */
  comments: RunComments;
}

/** Where the user replies to the shown run, keeping a draft per run. */
export function createReplyForm({
  context,
  runChanged,
  comments,
}: ReplyFormOptions): ReplyForm {
  const input = el('textarea', {
    className: 'field run-reply-input',
    rows: 3,
    placeholder: 'Reply (Ctrl+Enter to send)',
  });
  input.setAttribute('aria-label', 'Reply');
  const button = el('button', {
    type: 'submit',
    className: 'run-reply-send',
    textContent: 'Send',
  });
  const element = el('form', { className: 'run-reply' }, input, button);
  /** Replies typed but not sent, by run. */
  const drafts = new Map<string, string>();
  let replying = false;

  /** Comments waiting to go with a reply to the shown run. */
  function draftCount(): number {
    const id = context.selected;
    return id !== undefined && comments.runId === id
      ? comments.drafts().length
      : 0;
  }

  /**
   * Whether a send can go now: something to send, and no comment still
   * being written, which would be lost once the run goes back.
   */
  function ready(text: string, review: boolean): boolean {
    if (replying || !context.connected) return false;
    if (!text && !(review && draftCount() > 0)) return false;
    const unsaved = review ? comments.unsaved() : undefined;
    if (!unsaved) return true;
    unsaved.focus();
    context.onNotice('Save or cancel the comment you are writing first.');
    return false;
  }

  async function send(): Promise<void> {
    const id = context.selected;
    const text = input.value.trim();
    const shown = id === undefined ? undefined : context.list.get(id);
    const review = shown !== undefined && toReview(shown);
    if (!id || !ready(text, review)) return;
    const commented = review && draftCount() > 0;
    replying = true;
    button.disabled = true;
    button.textContent = 'Sending…';
    comments.setSending(true);
    try {
      // Sending back work to review takes its comments along.
      const run = review
        ? await context.api.call('runComments.send', { id, note: text })
        : await context.api.call('runs.reply', { id, text });
      if (review && !commented) didAction('run-sent-back');
      // Clear only what was sent; the user may have typed on.
      if (context.selected === id && input.value.trim() === text)
        input.value = '';
      drafts.delete(id);
      runChanged(run);
    } finally {
      replying = false;
      button.disabled = !context.connected;
      comments.setSending(false);
      const now = context.list.get(context.selected ?? '');
      if (now) render(now);
    }
  }

  function render(run: AgentRun): void {
    element.hidden = run.review === 'accepted' || run.review === 'discarded';
    const pending = toReview(run) ? draftCount() : 0;
    input.placeholder = placeholder(run, pending);
    button.textContent = pending > 0 ? `Send review (${pending})` : 'Send';
  }

  // The Send button says how many comments it takes along.
  comments.onChange(() => {
    const shown = context.list.get(context.selected ?? '');
    if (shown) render(shown);
  });

  element.addEventListener('submit', (event) => {
    event.preventDefault();
    void send().catch(context.onError);
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void send().catch(context.onError);
    }
  });

  return {
    element,
    input,
    render,
    open(id) {
      input.value = drafts.get(id) ?? '';
    },
    saveDraft() {
      if (context.selected !== undefined)
        drafts.set(context.selected, input.value);
    },
    send: () => send().catch(context.onError),
    setConnected() {
      button.disabled = !context.connected;
    },
  };
}

function placeholder(run: AgentRun, comments: number): string {
  const who = speakerOf(run);
  if (comments > 0)
    return comments === 1
      ? 'Add a note to your comment, or just send it (Ctrl+Enter to send)'
      : `Add a note to your ${comments} comments, or just send them (Ctrl+Enter to send)`;
  if (run.status === 'queued')
    return `Add to what ${who} is told when its turn comes (Ctrl+Enter to send)`;
  if (isRunLive(run.status))
    return RUN_HARNESSES[run.harness].repliesMidTurn
      ? `Message ${who} while it works (Ctrl+Enter to send)`
      : `Message ${who}: it reads this once its current turn ends (Ctrl+Enter to send)`;
  if (toReview(run))
    return `Send it back: tell ${who} what to change (Ctrl+Enter to send)`;
  if (run.status === 'interrupted')
    return 'Reply to resume this run (Ctrl+Enter to send)';
  return 'Reply to continue (Ctrl+Enter to send)';
}
