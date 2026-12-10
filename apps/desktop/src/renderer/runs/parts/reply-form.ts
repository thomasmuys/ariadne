import {
  isRunLive,
  RUN_HARNESSES,
  toReview,
  type AgentRun,
} from '@ariadne/contracts';
import { speakerOf } from '../state/run-text.ts';
import type { RunsContext } from './context.ts';
import { el } from '../../dom.ts';

export interface ReplyForm {
  readonly element: HTMLElement;
  readonly input: HTMLTextAreaElement;
  render(run: AgentRun): void;
  /** Puts back what the user typed for the run shown. */
  open(id: string): void;
  /** Keeps what is typed for the run shown, before another one shows. */
  saveDraft(): void;
  setConnected(): void;
}

interface ReplyFormOptions {
  context: RunsContext;
  /** The run the host sent back for the reply. */
  runChanged(run: AgentRun): void;
}

/** Where the user replies to the shown run, keeping a draft per run. */
export function createReplyForm({
  context,
  runChanged,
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

  async function send(): Promise<void> {
    const id = context.selected;
    const text = input.value.trim();
    if (!id || !text || replying || !context.connected) return;
    replying = true;
    button.disabled = true;
    try {
      const run = await context.api.call('runs.reply', { id, text });
      // Clear only what was sent; the user may have typed on.
      if (context.selected === id && input.value.trim() === text)
        input.value = '';
      drafts.delete(id);
      runChanged(run);
    } finally {
      replying = false;
      button.disabled = !context.connected;
    }
  }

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
    render(run) {
      element.hidden = run.review === 'accepted' || run.review === 'discarded';
      input.placeholder = placeholder(run);
    },
    open(id) {
      input.value = drafts.get(id) ?? '';
    },
    saveDraft() {
      if (context.selected !== undefined)
        drafts.set(context.selected, input.value);
    },
    setConnected() {
      button.disabled = !context.connected;
    },
  };
}

function placeholder(run: AgentRun): string {
  const who = speakerOf(run);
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
