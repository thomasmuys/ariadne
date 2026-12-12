import { isArchived, type ProjectMemory } from '@ariadne/contracts';
import { reverseUpdate } from '../conversations/changes.ts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { RpcError } from '../rpc.ts';
import { watchProjectPages } from './page-watch.ts';

/** How long after the last change to a Memory page clients hear of it. */
const TELL_AFTER_MS = 300;

/**
 * A project's memory (#1075): its Memory page, **Use my Memory in this
 * project**, and **Remember in project**. Every window hears when either
 * changes, so the Workspace tile and Settings follow.
 */
export function projectMemoryFeature(
  {
    workspace: { projects, pages, projectMemory },
    clients,
  }: Pick<HostContext, 'workspace' | 'clients'>,
  { tellAfterMs = TELL_AFTER_MS }: { tellAfterMs?: number } = {},
): HostFeature<
  | 'projects.memory'
  | 'projects.openMemory'
  | 'projects.useMyMemory'
  | 'projects.remember'
> {
  const tell = (data: ProjectMemory) =>
    clients.broadcast({ type: 'event', event: 'projects.memory', data });
  const watch = watchProjectPages({
    pages,
    projects,
    pagesOf: () => projectMemory.projectsWithPages(),
    read: (projectId) => projectMemory.read(projectId),
    tell,
    tellAfterMs,
  });

  /** Tells every window now, rather than after the pause. */
  const tellNow = (projectId: string): ProjectMemory => {
    const data = projectMemory.read(projectId);
    watch.heard(projectId, data);
    tell(data);
    return data;
  };

  /** Refuses a change to an archived project, as its pages' own do. */
  const inUse = (projectId: string) => {
    if (isArchived(projects.get(projectId)))
      throw new RpcError('bad_request', 'Restore the project first');
  };

  return {
    handlers: {
      'projects.memory': ({ projectId }) => {
        projects.get(projectId);
        return projectMemory.read(projectId);
      },
      'projects.openMemory': ({ projectId }) => {
        inUse(projectId);
        return projectMemory.open(projectId);
      },
      'projects.useMyMemory': ({ projectId, use }) => {
        inUse(projectId);
        projectMemory.setUsePersonal(projectId, use);
        return tellNow(projectId);
      },
      'projects.remember': ({ projectId, text }) => {
        inUse(projectId);
        if (!text.trim())
          throw new RpcError('bad_request', 'There is nothing to remember.');
        const { pageId, before } = projectMemory.add(projectId, text);
        const undo = reverseUpdate(before, pages.load(pageId));
        return {
          memory: tellNow(projectId),
          pageId,
          undo: Buffer.from(undo ?? new Uint8Array()).toString('base64'),
        };
      },
    },
    close() {
      watch.stop();
      return Promise.resolve();
    },
  };
}
