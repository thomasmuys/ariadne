import type { RpcMethodName } from '@ariadne/contracts';
import { join } from 'node:path';
import { FolderIndex } from '../folder-index/folder-index.ts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { ProjectFiles } from './browse.ts';

type ProjectFileMethod = Extract<RpcMethodName, `projectFiles.${string}`>;

/** Browsing projects' linked folders: the `projectFiles.*` methods. */
export function projectFileFeature({
  workspace: { projects, pages },
  dataFolder,
}: HostContext): HostFeature<ProjectFileMethod> {
  const index = new FolderIndex({
    folder: dataFolder && join(dataFolder, 'folder-index'),
  });
  const linked = () =>
    projects.list().flatMap((project) => project.folders.map((f) => f.path));
  index.track(linked());
  const stopTracking = projects.onChange(() => {
    index.track(linked());
  });
  const files = new ProjectFiles({ projects, pages, index });
  return {
    handlers: {
      'projectFiles.list': ({ projectId, path }) => files.list(projectId, path),
      'projectFiles.search': ({ projectId, query }) =>
        files.search(projectId, query),
      'projectFiles.searchText': ({ projectId, query }) =>
        files.searchText(projectId, query),
      'projectFiles.linkInPage': async ({ projectId, path, pageId }) => {
        await files.linkInPage(projectId, path, pageId);
        return { pageId };
      },
      'projectFiles.locate': ({ path }) => files.locate(path),
    },
    close: async () => {
      stopTracking();
      await index.close();
    },
  };
}
