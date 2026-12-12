import type { ResourceUse } from '@ariadne/contracts';
import type { RendererIpc } from '../bridge-ipc.ts';

/** A window asks what Ariadne uses of the computer now (`ResourceUse`). */
export const RESOURCES_CHANNEL = 'ariadne:resources';

export type { ResourceUse };

export interface ResourcesApi {
  resources(): Promise<ResourceUse>;
}

export function resourcesApi(ipc: RendererIpc): ResourcesApi {
  return {
    resources: () => ipc.invoke(RESOURCES_CHANNEL) as Promise<ResourceUse>,
  };
}
