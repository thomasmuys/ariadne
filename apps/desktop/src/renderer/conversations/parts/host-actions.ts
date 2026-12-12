import type {
  AssistantChoice,
  AttachmentInput,
  Conversation,
  ConversationPage,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import type { ShowNotice } from '../../notice.ts';
import {
  movedText,
  projectById,
  type ChatProjects,
} from '../state/chat-projects.ts';
import type { OpenConversation } from '../state/conversation-state.ts';

/**
 * Asking, stopping a reply, renaming and deleting a conversation, and
 * opening a file a question carried.
 */
export function hostActions(
  api: Pick<AriadneBridge, 'call'>,
  {
    open,
    took,
    onError,
    aboutPage,
    projects,
    showNotice,
    openFile = () => {},
  }: {
    open: () => OpenConversation;
    took: (conversation: Conversation) => void;
    onError: (error: unknown) => void;
    aboutPage?: (() => Promise<ConversationPage | undefined>) | undefined;
    projects?: ChatProjects | undefined;
    showNotice?: ShowNotice | undefined;
    openFile?: ((file: { id: string; name: string }) => void) | undefined;
  },
) {
  /** Moves conversation `id` to `projectId`, saying so with Undo. */
  const move = (id: string, projectId: string | null, undoTo?: string | null) =>
    void api
      .call('conversations.move', { id, projectId })
      .then((moved) => {
        took(moved);
        if (undoTo === undefined) return;
        showNotice?.(movedText(moved.title, projectById(projects, projectId)), {
          label: 'Undo',
          run: () => move(id, undoTo),
        });
      })
      .catch(onError);
  return {
    openFile,
    async send(
      text: string,
      ai: AssistantChoice | undefined,
      attachments: AttachmentInput[],
      replaces: number | undefined,
    ): Promise<boolean> {
      const target = open();
      const sent = await (aboutPage?.() ?? Promise.resolve(undefined))
        .then((page) =>
          api.call('conversations.send', {
            id: target.id,
            text,
            ...(ai ? { ai } : {}),
            ...(page ? { page } : {}),
            attachments,
            projectId: projects?.chosen()?.id ?? null,
            ...(replaces === undefined ? {} : { replaces }),
          }),
        )
        .catch((error: unknown) => void onError(error));
      if (!sent) return false;
      target.isNew = false;
      took(sent);
      return true;
    },
    stop: () =>
      void api
        .call('conversations.stop', { id: open().id })
        .then(took)
        .catch(onError),
    rename: (id: string, title: string) =>
      void api
        .call('conversations.rename', { id, title })
        .then(took)
        .catch(onError),
    move: (id: string, projectId: string | null, from: string | null) =>
      move(id, projectId, from),
    // The host's event takes the conversation away.
    remove: (id: string) =>
      void api.call('conversations.delete', { id }).catch(onError),
  };
}
