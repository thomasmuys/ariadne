import type { ReplyChange } from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import type { OpenConversation } from '../state/conversation-state.ts';

export interface Undo {
  /** Takes back a change a reply made; a second press while it runs does nothing. */
  undo(change: ReplyChange): void;
  /** Changes whose undo is on its way. */
  readonly undoing: ReadonlySet<number>;
}

/** Undo for the changes listed under replies in a conversation. */
export function createUndo({
  api,
  onError,
  open,
  redraw,
}: {
  api: Pick<AriadneBridge, 'call'>;
  onError(error: unknown): void;
  /** The open conversation. */
  open: () => OpenConversation;
  redraw(): void;
}): Undo {
  const undoing = new Set<number>();
  return {
    undoing,
    undo(change) {
      if (undoing.has(change.id)) return;
      undoing.add(change.id);
      const target = open();
      redraw();
      api
        .call('conversations.undo', { changeId: change.id })
        .then(({ conversationId, message }) => {
          // The host's event may come first or after: either fills it in.
          if (conversationId === target.id) target.add(message);
        })
        .catch(onError)
        .finally(() => {
          undoing.delete(change.id);
          redraw();
        });
    },
  };
}
