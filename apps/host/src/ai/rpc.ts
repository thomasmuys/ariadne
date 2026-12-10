import type { RpcMethodName } from '@ariadne/contracts';
import { aiHandlers, AiService } from './ai.ts';
import {
  sendEvent,
  type Connection,
  type HostContext,
  type HostFeature,
} from '../host-feature.ts';

/** Ask AI about the open page, with the user's own provider keys. */
export function aiFeature({
  db,
  workspace,
  aiModel,
}: HostContext): HostFeature<Extract<RpcMethodName, `ai.${string}`>> {
  const ai = new AiService({
    db,
    pages: workspace.pages,
    tasks: workspace.tasks,
    semantic: workspace.semantic,
    comments: workspace.comments,
    memory: workspace.memory,
    ...(aiModel ? { model: aiModel } : {}),
  });
  return {
    handlers: aiHandlers<Connection>(ai, sendEvent),
    disconnect: (connection) => ai.cancelAll(connection),
  };
}
