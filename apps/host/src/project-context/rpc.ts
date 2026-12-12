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
  /**
   * What clients last heard per project, so a tree change elsewhere (any
   * page made or moved) tells nobody. One entry per project with a page.
   */
  const told = new Map<string, string>();
  /** Pages edited since the last sweep; cleared by every sweep. */
  const edited = new Set<string>();
  let treeChanged = false;
  let sweep: NodeJS.Timeout | undefined;

  const tell = (projectId: string, live: ReadonlySet<string>) => {
    // Deleted meanwhile: its project_context row went with it.
    if (!live.has(projectId)) {
      told.delete(projectId);
      return;
    }
    const data = instructions.read(projectId);
    const key = JSON.stringify(data);
    if (told.get(projectId) === key) return;
    told.set(projectId, key);
    clients.broadcast({ type: 'event', event: 'projects.instructions', data });
  };

  /** One pass per pause, however many pages changed: bulk edits stay cheap. */
  const tellChanged = () => {
    sweep = undefined;
    const projectIds = new Set<string>();
    for (const { projectId, pageId } of instructions.projectsWithPages())
      if (treeChanged || edited.has(pageId)) projectIds.add(projectId);
    if (treeChanged)
      for (const projectId of told.keys()) projectIds.add(projectId);
    edited.clear();
    treeChanged = false;
    if (projectIds.size === 0) return;
    const live = new Set(projects.list().map((project) => project.id));
    for (const projectId of projectIds) tell(projectId, live);
  };

  // The listener only notes what changed, so a bulk change costs no queries.
  const stop = pages.onChange((change) => {
    if (change.kind === 'update') edited.add(change.id);
    // Made, renamed, trashed or restored: the tree doesn't say which page.
    else if (change.kind === 'tree') treeChanged = true;
    else return;
    clearTimeout(sweep);
    sweep = setTimeout(tellChanged, tellAfterMs);
    sweep.unref();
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
      clearTimeout(sweep);
      edited.clear();
      told.clear();
      return Promise.resolve();
    },
  };
}
