import type { HostContext, HostFeature } from '../host-feature.ts';
import { projectWorkspace } from './workspace.ts';

/**
 * A project's context for agents and for its home: for now its workspace,
 * what each linked folder is on disk. Instructions, memory and shared files
 * join it as epic #896 builds them.
 */
export function projectContextFeature({
  workspace: { projects },
}: Pick<HostContext, 'workspace'>): HostFeature<'projects.workspace'> {
  return {
    handlers: {
      'projects.workspace': async ({ projectId }) =>
        projectWorkspace(projects.get(projectId)),
    },
  };
}
