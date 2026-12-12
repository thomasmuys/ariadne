import { isArchived } from '@ariadne/contracts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { RpcError } from '../rpc.ts';
import { watchProjectPages } from './page-watch.ts';
import { projectWorkspace } from './workspace.ts';

/** How long after the last change to an Instructions page clients hear of it. */
const TELL_AFTER_MS = 300;

/**
 * A project's context for agents and for its home: its workspace (what
 * each linked folder is on disk), its instructions and its repositories'
 * own instruction files. Memory is `projectMemoryFeature`; shared files
 * join as epic #896 builds them.
 */
export function projectContextFeature(
  {
    workspace: { projects, pages, instructions, repositories },
    clients,
  }: Pick<HostContext, 'workspace' | 'clients'>,
  { tellAfterMs = TELL_AFTER_MS }: { tellAfterMs?: number } = {},
): HostFeature<
  | 'projects.workspace'
  | 'projects.instructions'
  | 'projects.openInstructions'
  | 'projects.repositoryInstructions'
  | 'projects.followRepository'
  | 'projects.useRepositoryFileOnly'
  | 'projects.instructionsFile'
  | 'projects.saveInstructionsFile'
  | 'projects.undoInstructionsFile'
> {
  const watch = watchProjectPages({
    pages,
    projects,
    pagesOf: () => instructions.projectsWithPages(),
    read: (projectId) => instructions.read(projectId),
    tell: (data) =>
      clients.broadcast({
        type: 'event',
        event: 'projects.instructions',
        data,
      }),
    tellAfterMs,
  });

  /** Tells every window what the project's repositories now are. */
  const tellRepositories = async (projectId: string) => {
    const data = await repositories.list(projectId);
    clients.broadcast({
      type: 'event',
      event: 'projects.repositoryInstructions',
      data,
    });
    return data;
  };

  /** Refuses a change to an archived project, as the page's own does. */
  const inUse = (projectId: string) => {
    if (isArchived(projects.get(projectId)))
      throw new RpcError('bad_request', 'Restore the project first');
  };

  return {
    handlers: {
      'projects.workspace': async ({ projectId }) =>
        projectWorkspace(projects.get(projectId)),
      'projects.instructions': ({ projectId }) => {
        projects.get(projectId);
        return instructions.read(projectId);
      },
      'projects.openInstructions': ({ projectId }) => {
        inUse(projectId);
        return instructions.open(projectId);
      },
      'projects.repositoryInstructions': ({ projectId }) =>
        repositories.list(projectId),
      'projects.followRepository': async ({ projectId, root, follow }) => {
        inUse(projectId);
        await repositories.follow(projectId, root, follow);
        return tellRepositories(projectId);
      },
      'projects.useRepositoryFileOnly': ({ projectId, fileOnly }) => {
        inUse(projectId);
        const data = instructions.setFileOnly(projectId, fileOnly);
        watch.heard(projectId, data);
        clients.broadcast({
          type: 'event',
          event: 'projects.instructions',
          data,
        });
        return data;
      },
      'projects.instructionsFile': ({ projectId, root }) =>
        repositories.fileSave(projectId, root),
      'projects.saveInstructionsFile': async ({ projectId, root }) => {
        inUse(projectId);
        const saved = await repositories.saveFile(projectId, root);
        await tellRepositories(projectId);
        return saved;
      },
      'projects.undoInstructionsFile': async ({ projectId, root }) => {
        const undone = await repositories.undoFile(projectId, root);
        await tellRepositories(projectId);
        return undone;
      },
    },
    close() {
      watch.stop();
      return Promise.resolve();
    },
  };
}
