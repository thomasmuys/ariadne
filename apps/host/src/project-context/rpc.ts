import { isArchived } from '@ariadne/contracts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { RpcError } from '../rpc.ts';
import { projectWorkspace } from './workspace.ts';

/** How long after the last change to an Instructions page clients hear of it. */
const TELL_AFTER_MS = 300;

/**
 * A project's context for agents and for its home: its workspace (what
 * each linked folder is on disk) and its instructions. Memory and shared
 * files join it as epic #896 builds them.
 */
export function projectContextFeature(
  {
    workspace: { projects, pages, instructions },
    clients,
  }: Pick<HostContext, 'workspace' | 'clients'>,
  { tellAfterMs = TELL_AFTER_MS }: { tellAfterMs?: number } = {},
): HostFeature<
  'projects.workspace' | 'projects.instructions' | 'projects.openInstructions'
> {
  /** A telling waiting per project, put off by each change: once per pause. */
  const waiting = new Map<string, NodeJS.Timeout>();
  /**
   * What clients last heard per project, so a tree change elsewhere (any
   * page made or moved) tells nobody. One entry per project with a page.
   */
  const told = new Map<string, string>();

  const tell = (projectId: string) => {
    waiting.delete(projectId);
    // Deleted meanwhile: its project_context row went with it.
    if (!projects.list().some((project) => project.id === projectId)) {
      told.delete(projectId);
      return;
    }
    const data = instructions.read(projectId);
    const key = JSON.stringify(data);
    if (told.get(projectId) === key) return;
    told.set(projectId, key);
    clients.broadcast({ type: 'event', event: 'projects.instructions', data });
  };

  const tellSoon = (projectId: string) => {
    clearTimeout(waiting.get(projectId));
    const timer = setTimeout(() => tell(projectId), tellAfterMs);
    timer.unref();
    waiting.set(projectId, timer);
  };

  const stop = pages.onChange((change) => {
    if (change.kind === 'update') {
      const projectId = instructions.projectOfPage(change.id);
      if (projectId !== undefined) tellSoon(projectId);
    } else if (change.kind === 'tree') {
      // Made, renamed, trashed or restored: the tree doesn't say which page.
      for (const { projectId } of instructions.projectsWithPages())
        tellSoon(projectId);
    }
  });

  return {
    handlers: {
      'projects.workspace': async ({ projectId }) =>
        projectWorkspace(projects.get(projectId)),
      'projects.instructions': ({ projectId }) => {
        projects.get(projectId);
        return instructions.read(projectId);
      },
      'projects.openInstructions': ({ projectId }) => {
        if (isArchived(projects.get(projectId)))
          throw new RpcError('bad_request', 'Restore the project first');
        return instructions.open(projectId);
      },
    },
    close() {
      stop();
      for (const timer of waiting.values()) clearTimeout(timer);
      waiting.clear();
      told.clear();
      return Promise.resolve();
    },
  };
}
