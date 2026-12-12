import {
  answerGroups,
  lastQuestion,
  shownAnswer,
  type AssistantChoice,
  type Conversation,
  type ConversationMessage,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import type { OpenConversation } from '../state/conversation-state.ts';
import type { Composer } from './composer.ts';
import type { ProjectOf } from './connection-note.ts';

/**
 * Edit, Retry and flipping between answers. Edit puts the question in the
 * composer; Retry and flips go through the host. A flip shows at
 * once and the host's events confirm it; Retry hands the keyboard to the
 * question box, since its button goes while the answer is on its way.
 */
export function answerActions(
  api: Pick<AriadneBridge, 'call'>,
  {
    open,
    took,
    redraw,
    reload,
    composer,
    project,
    onError,
  }: {
    open: () => OpenConversation;
    took: (conversation: Conversation) => void;
    redraw: () => void;
    /** Loads the open conversation's messages again, after a refused flip. */
    reload: () => Promise<void>;
    composer: () => Composer;
    /** The chosen project, which the host falls back on. */
    project?: ProjectOf | undefined;
    onError: (error: unknown) => void;
  },
) {
  return {
    edit: (question: ConversationMessage) => composer().edit(question),
    models: () => composer().models(),
    modelName: (ai: AssistantChoice | null) => composer().modelName(ai),
    retry(answer: ConversationMessage, ai?: AssistantChoice): void {
      const { input } = composer();
      const pane = input.closest('.chat-pane');
      const active = document.activeElement;
      // Retry, or the menu item picked (which took focus to the body as the
      // menu closed), goes while the answer is on its way.
      if (!active || active === document.body || pane?.contains(active))
        input.focus();
      api
        .call('conversations.retry', {
          answerId: answer.id,
          ...(ai ? { ai } : {}),
          projectId: project?.()?.id ?? null,
        })
        .then(took)
        .catch(onError);
    },
    showAnswer(answer: ConversationMessage): void {
      const target = open();
      target.showAnswer(answer.id);
      redraw();
      api
        .call('conversations.showAnswer', { answerId: answer.id })
        .catch((error: unknown) => {
          onError(error);
          // What shows goes back to what the host has.
          if (target === open()) return reload();
        })
        .catch(onError);
    },
  };
}

/** Edit and Retry on the open conversation's last question, for commands and ↑. */
export function createLastAnswer({
  open,
  changeable,
  composer,
  retry,
  retryWaits = () => false,
}: {
  open: () => OpenConversation;
  /** Whether the open conversation is stored, connected and not answering. */
  changeable: () => boolean;
  composer: () => Pick<Composer, 'edit'>;
  retry: (answer: ConversationMessage) => void;
  /** Whether Retry on an answer waits for its connection to be fixed. */
  retryWaits?: (answer: ConversationMessage) => boolean;
}) {
  return {
    editLast(): boolean {
      const question = changeable() && lastQuestion(open().messages());
      if (!question) return false;
      composer().edit(question);
      return true;
    },
    retryLast(): boolean {
      const last = answerGroups(open().messages()).at(-1);
      const answer =
        changeable() && last?.question && shownAnswer(last.answers);
      if (!answer || retryWaits(answer)) return false;
      retry(answer);
      return true;
    },
    canChange: () =>
      changeable() && lastQuestion(open().messages()) !== undefined,
  };
}
