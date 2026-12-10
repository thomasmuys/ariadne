import type { RpcMethodName } from '@ariadne/contracts';
import { aiHandlers, AiService } from './ai.ts';
import {
  sendEvent,
  type Connection,
  type HostContext,
  type HostFeature,
} from '../host-feature.ts';

/** Asking a model with the user's own provider keys (Mail; any provider in #542). */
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
