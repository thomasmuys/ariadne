import type { HostEvent, RpcMethodName } from '@ariadne/contracts';
import { AddedConnections } from '../ai/added-connections.ts';
import { AiService } from '../ai/ai.ts';
import { IdentityStore } from '../identities/store.ts';
import { claudeAccess } from '../claude-code/claude-complete.ts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { MailStore } from '../mail/store.ts';
import { workspaceServer } from '../mcp.ts';
import type { ProjectTextSearch } from '../project-files/mcp.ts';
import type { RpcHandlers } from '../rpc.ts';
import { acpAccess } from '../acp/acp-access.ts';
import { ANTIGRAVITY_CLI } from '../acp/acp-agents.ts';
import { checkAcpSession } from '../acp/acp-session-check.ts';
import { testConnection } from './connection-test.ts';
import { Conversations, type ConversationChange } from './conversations.ts';

type ConversationMethod = Extract<RpcMethodName, `conversations.${string}`>;

/**
 * Chat conversations about the whole workspace, with its tools, and a
 * search inside projects' linked folders when given.
 */
export function conversationFeature(
  { db, workspace, clients, tracker, claude, aiModel, dataFolder }: HostContext,
  projectFiles?: ProjectTextSearch,
): HostFeature<ConversationMethod | 'connections.test'> {
  const {
    pages,
    tasks,
    semantic,
    comments,
    projects,
    memory,
    artifacts,
    files,
  } = workspace;
  const mail = new MailStore(db);
  const connections = new AddedConnections({ db, dataFolder });
  const identities = new IdentityStore({ db, connections });
  /** Stops connection tests that run outside `Conversations`. */
  const closing = new AbortController();
  const ai = new AiService({
    db,
    claude: claudeAccess(claude),
    ...(aiModel ? { model: aiModel } : {}),
  });
  const conversations: Conversations = new Conversations({
    db,
    pages,
    tasks,
    artifacts,
    comments,
    memory,
    tools: (around) =>
      workspaceServer({
        pages,
        tasks,
        semantic,
        comments,
        projects,
        artifacts,
        files: (id) => files.info(id),
        conversationTitle: (id) => conversations.title(id),
        mailSubject: (messageId) => mail.subjectOf(messageId),
        projectFiles,
        around,
      }),
    ai,
    tracker,
    connections,
    identityOf: (projectId) => {
      const project =
        projectId === null
          ? undefined
          : projects.list().find((p) => p.id === projectId);
      return identities.resolve(project?.identityId ?? null);
    },
    ...claude,
  });
  conversations.onChange((change) =>
    clients.broadcast(conversationEvent(change)),
  );
  return {
    handlers: {
      ...conversationHandlers(conversations),
      'connections.test': ({ id }) =>
        testConnection(
          conversations,
          {
            local: ai.local,
            antigravity: () =>
              checkAcpSession(acpAccess(ANTIGRAVITY_CLI), {
                signal: closing.signal,
              }),
          },
          id,
        ),
    },
    // Replies on their way keep what they got so far.
    close: () => {
      closing.abort();
      return conversations.close();
    },
  };
}

/** The `conversations.*` RPC methods: thin adapters over `Conversations`. */
function conversationHandlers<C>(
  conversations: Conversations,
): Pick<RpcHandlers<C>, ConversationMethod> {
  return {
    'conversations.list': () => conversations.list(),
    'conversations.get': ({ id }) => conversations.get(id),
    'conversations.send': ({ id, text, ai, page, projectId }) =>
      conversations.send(id, text, {
        ...(ai ? { ai } : {}),
        ...(page ? { page } : {}),
        ...(projectId ? { projectId } : {}),
      }),
    'conversations.stop': ({ id }) => conversations.stop(id),
    'conversations.rename': ({ id, title }) => conversations.rename(id, title),
    'conversations.delete': ({ id }) => ({
      deleted: conversations.delete(id),
    }),
    'conversations.undo': ({ changeId }) => conversations.undo(changeId),
    'conversations.answerMemory': ({ messageId, index, save }) =>
      conversations.answerMemory(messageId, index, save),
  };
}

/**
 * The event clients hear about a change. Every client hears every change,
 * the one that asked too: replies come on their own, and its other windows
 * share its connection.
 */
export function conversationEvent(change: ConversationChange): HostEvent {
  switch (change.kind) {
    case 'conversation':
      return {
        type: 'event',
        event: 'conversations.changed',
        data: { conversation: change.conversation },
      };
    case 'deleted':
      return {
        type: 'event',
        event: 'conversations.deleted',
        data: { id: change.id },
      };
    case 'message':
      return {
        type: 'event',
        event: 'conversation.message',
        data: {
          conversationId: change.conversationId,
          message: change.message,
        },
      };
    case 'progress':
      return {
        type: 'event',
        event: 'conversation.progress',
        data: {
          conversationId: change.conversationId,
          ...(change.text === undefined ? {} : { text: change.text }),
          ...(change.step === undefined ? {} : { step: change.step }),
        },
      };
  }
}
