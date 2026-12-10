import type { RpcMethodName } from '@ariadne/contracts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { ProjectFiles } from './browse.ts';

type ProjectFileMethod = Extract<RpcMethodName, `projectFiles.${string}`>;

/** Browsing projects' linked folders: the `projectFiles.*` methods. */
export function projectFileFeature({
  workspace: { projects, pages },
}: HostContext): HostFeature<ProjectFileMethod> {
  const files = new ProjectFiles({ projects, pages });
  return {
    handlers: {
      'projectFiles.list': ({ projectId, path }) => files.list(projectId, path),
      'projectFiles.search': ({ projectId, query }) =>
        files.search(projectId, query),
      'projectFiles.linkInPage': async ({ projectId, path, pageId }) => {
        await files.linkInPage(projectId, path, pageId);
        return { pageId };
      },
      'projectFiles.locate': async ({ path }) => ({
        path: await files.locate(path),
      }),
    },
  };
}
