import type { RpcMethodName } from '@ariadne/contracts';
import { aiHandlers, AiService } from './ai.ts';
import type { HostContext, HostFeature } from '../host-feature.ts';

/** The local model server's settings, and the note about removed API keys. */
export function aiFeature({
  db,
}: HostContext): HostFeature<Extract<RpcMethodName, `ai.${string}`>> {
  return { handlers: aiHandlers(new AiService({ db })) };
}
