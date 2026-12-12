import type { HostContext, HostFeature } from '../host-feature.ts';
import { projectWorkspace } from './workspace.ts';

/** How long after a change to an Instructions page clients hear its size. */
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
  /** A telling waiting per project, so typing tells once per pause. */
  const waiting = new Map<string, NodeJS.Timeout>();

  const tell = (projectId: string) => {
    waiting.delete(projectId);
    // Deleted meanwhile: its project_context row went with it.
    if (!projects.list().some((project) => project.id === projectId)) return;
    clients.broadcast({
      type: 'event',
      event: 'projects.instructions',
      data: instructions.read(projectId),
    });
  };

  const tellSoon = (projectId: string) => {
    if (waiting.has(projectId)) return;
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
      'projects.openInstructions': ({ projectId }) =>
        instructions.open(projectId),
    },
    close() {
      stop();
      for (const timer of waiting.values()) clearTimeout(timer);
      waiting.clear();
      return Promise.resolve();
    },
  };
}
