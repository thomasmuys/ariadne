import type { RpcMethodName } from '@ariadne/contracts';
import { AiService } from '../ai/ai.ts';
import { connectionEnv } from '../ai/sign-in-folder.ts';
import { claudeAccess } from '../claude-code/claude-complete.ts';
import {
  sendEvent,
  type Connection,
  type HostContext,
  type HostFeature,
} from '../host-feature.ts';
import { projectIdentity } from '../identities/store.ts';
import { storedMarkdown } from '../stored-markdown.ts';
import { labelNames } from '../tasks/label-names.ts';
import { contentUpdate } from './content.ts';
import { Rewriter, type RewriteListener } from './rewriter.ts';

type RewriteMethod = Extract<RpcMethodName, `rewrite.${string}`>;

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

/** Tells the client that started rewrite `id` how it goes. */
function listenerFor(connection: Connection, id: string): RewriteListener {
  return {
    progress: (content) =>
      sendEvent(connection, {
        type: 'event',
        event: 'rewrite.progress',
        data: { id, content: base64(content) },
      }),
    done: (content, error) =>
      sendEvent(connection, {
        type: 'event',
        event: 'rewrite.done',
        data: { id, content: content && base64(content), error },
      }),
  };
}

/**
 * Ask AI: rewrites of selected text, on the project's model and signed in
 * as the project's identity. Only the client that asked hears the answer.
 */
export function rewriteFeature({
  db,
  workspace,
  aiModel,
  claude,
}: HostContext): HostFeature<RewriteMethod> {
  const { connections, identities, projects, pages, tasks, files, usage } =
    workspace;
  const identity = (projectId: string | null) =>
    projectIdentity(identities, projects, projectId);
  const ai = new AiService({
    db,
    claude: claudeAccess(claude),
    ...(aiModel ? { model: aiModel } : {}),
    signIn: (projectId) =>
      connectionEnv(connections, identity(projectId).connections.claude),
    usage: {
      store: usage,
      spender: (projectId) => {
        const { id, connections: own } = identity(projectId);
        return { identityId: id, connection: own.claude };
      },
    },
  });
  const rewriter = new Rewriter({
    ai,
    toMarkdown: (content) => storedMarkdown(content, { pages, tasks }),
    toContent: (markdown) =>
      contentUpdate(markdown, {
        labels: labelNames(tasks),
        files: (id) => files.info(id),
      }),
  });
  return {
    handlers: {
      'rewrite.start': (params, connection) => {
        rewriter.start(
          {
            ...params,
            selection: Buffer.from(params.selection, 'base64'),
            draft:
              params.draft === undefined
                ? undefined
                : Buffer.from(params.draft, 'base64'),
          },
          connection,
          listenerFor(connection, params.id),
        );
        return { id: params.id };
      },
      'rewrite.stop': ({ id }, connection) => ({
        stopped: rewriter.stop(id, connection),
      }),
    },
    disconnect: (connection) => rewriter.drop(connection),
    close: () => {
      rewriter.close();
      return Promise.resolve();
    },
  };
}
