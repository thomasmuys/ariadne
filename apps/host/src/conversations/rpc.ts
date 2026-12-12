import type { HostEvent, RpcMethodName } from '@ariadne/contracts';
import { AiService } from '../ai/ai.ts';
import { claudeAccess } from '../claude-code/claude-complete.ts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { projectIdentity } from '../identities/store.ts';
import type { Backlinks } from '../backlinks/backlinks.ts';
import type { CalendarStore } from '../calendars/store.ts';
import type { MailAgent } from '../mail/agent.ts';
import { MailStore } from '../mail/store.ts';
import { workspaceServer } from '../mcp.ts';
import type { ProjectTextSearch } from '../project-files/mcp.ts';
import type { RpcHandlers } from '../rpc.ts';
import type { UsageReader } from '../usage/mcp.ts';
import type { SharedFileTools } from '../shared-files/mcp.ts';
import type { SharedFiles } from '../shared-files/shared-files.ts';
import { acpAccess } from '../acp/acp-access.ts';
import { ANTIGRAVITY_CLI } from '../acp/acp-agents.ts';
import { checkAcpSession } from '../acp/acp-session-check.ts';
import { testConnection } from './connection-test.ts';
import { Conversations, type ConversationChange } from './conversations.ts';
import { saveAnswer, type SaveAnswerStores } from './save-answer.ts';
import { AssistantPromptStore } from './assistant-prompts.ts';
import { ConversationSearch } from './search.ts';
import { ConversationStore } from './store.ts';

type ConversationMethod = Extract<
  RpcMethodName,
  `conversations.${string}` | `assistantPrompts.${string}`
>;

/** The tools of other features the chat gets, when the host has them. */
interface ConversationTools {
  projectFiles?: ProjectTextSearch;
  mail?: MailAgent;
  calendars?: Pick<CalendarStore, 'list' | 'events'>;
  backlinks?: Backlinks;
  usage?: UsageReader;
  /** A project's shared files: the chat's tools, and what undoes their changes. */
  sharedFiles?: SharedFileTools & { files: SharedFiles };
}

/**
 * Chat conversations about the whole workspace, with its tools, and a
 * search inside projects' linked folders when given.
 */
export function conversationFeature(
  { db, workspace, clients, tracker, claude, aiModel }: HostContext,
  {
    projectFiles,
    mail: mailAgent,
    calendars,
    backlinks,
    usage,
    sharedFiles,
  }: ConversationTools = {},
): HostFeature<ConversationMethod | 'connections.test'> {
  const {
    pages,
    databases,
    tasks,
    comments,
    projects,
    memory,
    projectMemory,
    instructions,
    repositories,
    artifacts,
    files,
    connections,
    identities,
  } = workspace;
  const mail = new MailStore(db);
  const search = new ConversationSearch(db);
  const assistantPrompts = new AssistantPromptStore(db);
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
    databases,
    tasks,
    artifacts,
    comments,
    files,
    memory,
    projectMemory,
    instructions,
    repositories,
    mail: mailAgent,
    sharedFiles: sharedFiles?.files,
    tools: (around) =>
      workspaceServer({
        userOnly: (id) => instructions.userOnly(id),
        pages,
        databases,
        tasks,
        semantic: workspace.semantic,
        comments,
        projects,
        activity: workspace.activity,
        artifacts,
        files: (id) => files.info(id),
        conversationTitle: (id) => conversations.title(id),
        assistantPrompts,
        conversationSearch: search,
        // No move_conversation: the chat's changes all have Undo under the
        // reply, and the user moves conversations from their header.
        mailSubject: (messageId) => mail.subjectOf(messageId),
        projectFiles,
        mail: mailAgent,
        calendars,
        backlinks,
        usage,
        sharedFolders: workspace.sharedFolders,
        sharedFiles,
        around,
        actor: { kind: 'assistant' },
      }),
    ai,
    tracker,
    connections,
    identityOf: (projectId) => projectIdentity(identities, projects, projectId),
    usage: workspace.usage,
    ...claude,
  });
  conversations.onChange((change) =>
    clients.broadcast(conversationEvent(change)),
  );
  return {
    handlers: {
      ...conversationHandlers(
        conversations,
        search,
        {
          store: new ConversationStore(db, () => new Date()),
          pages,
        },
        { assistantPrompts, clients },
      ),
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
    agentTools: {
      assistantPrompts,
      conversationSearch: search,
      conversationMoves: conversations,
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
  search: ConversationSearch,
  saving: SaveAnswerStores,
  {
    assistantPrompts,
    clients,
  }: {
    assistantPrompts: AssistantPromptStore;
    clients: HostContext['clients'];
  },
): Pick<RpcHandlers<C>, ConversationMethod> {
  return {
    'assistantPrompts.list': () => assistantPrompts.list(),
    'assistantPrompts.change': (change) => {
      const data = assistantPrompts.change(change);
      clients.broadcast({
        type: 'event',
        event: 'assistantPrompts.changed',
        data,
      });
      return null;
    },
    'conversations.list': () => conversations.list(),
    'conversations.search': (asked) => search.search(asked),
    'conversations.get': ({ id }) => conversations.get(id),
    'conversations.send': ({
      id,
      text,
      ai,
      page,
      projectId,
      attachments,
      replaces,
    }) =>
      conversations.send(id, text, {
        ...(ai ? { ai } : {}),
        ...(page ? { page } : {}),
        ...(projectId ? { projectId } : {}),
        attachments,
        replaces,
      }),
    'conversations.retry': ({ answerId, ai, projectId }) =>
      conversations.retry(answerId, {
        ai,
        ...(projectId ? { projectId } : {}),
      }),
    'conversations.showAnswer': ({ answerId }) =>
      conversations.showAnswer(answerId),
    'conversations.stop': ({ id }) => conversations.stop(id),
    'conversations.rename': ({ id, title }) => conversations.rename(id, title),
    'conversations.move': ({ id, projectId }) =>
      conversations.move(id, projectId),
    'conversations.delete': ({ id }) => ({
      deleted: conversations.delete(id),
    }),
    'conversations.undo': ({ changeId }) => conversations.undo(changeId),
    'conversations.answerMemory': ({ messageId, index, save, scope }) =>
      conversations.answerMemory(messageId, index, save, scope),
    'conversations.saveToPage': (asked) => saveAnswer(saving, asked),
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
    case 'removed':
      return {
        type: 'event',
        event: 'conversation.removed',
        data: { conversationId: change.conversationId, ids: change.ids },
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
