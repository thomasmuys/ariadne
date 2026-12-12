import type { FolderSearchSettings, RpcMethodName } from '@ariadne/contracts';
import { join } from 'node:path';
import { FolderIndex } from '../folder-index/folder-index.ts';
import type { AgentTools, HostContext, HostFeature } from '../host-feature.ts';
import { RpcError } from '../rpc.ts';
import { ProjectFiles } from './browse.ts';
import {
  folderSearchChoices,
  leaveOutFolder,
  searchedFolders,
  searchesNewFolders,
  searchRules,
  setFolderSearch,
  setGeneratedSearch,
  setLeftOut,
  setSearchesNewFolders,
} from '../project-folder-search.ts';

type ProjectFileMethod = Extract<RpcMethodName, `projectFiles.${string}`>;

/** Browsing projects' linked folders: the `projectFiles.*` methods. */
export function projectFileFeature({
  db,
  workspace: { projects, pages, sharedFolders },
  dataFolder,
  folderReadDelayMs,
}: HostContext): HostFeature<ProjectFileMethod> & {
  agentTools: Required<Pick<AgentTools, 'projectFiles'>>;
} {
  const index = new FolderIndex({
    folder: dataFolder && join(dataFolder, 'folder-index'),
    delayMs: folderReadDelayMs,
  });
  /** Linked folders searched inside, then shared folders (#1182). */
  const searched = () => [
    ...searchedFolders(db),
    ...sharedFolders.searched().map((shared) => shared.path),
  ];
  // Folders switched off are not tracked, so their index files go.
  const retrack = () => {
    index.track(searched(), searchRules(db));
  };
  retrack();
  const stopTracking = projects.onChange(retrack);
  const stopTrackingShared = sharedFolders.onChange(retrack);
  const files = new ProjectFiles({
    projects,
    pages,
    index,
    searched: () => new Set(searched()),
    rules: () => searchRules(db),
    shared: sharedFolders,
  });

  /** Settings › Data › Folder search, as it is now. */
  async function settings(): Promise<FolderSearchSettings> {
    const choices = folderSearchChoices(db);
    const read = choices.filter((each) => each.on).map((each) => each.folder);
    const [statuses, generated] = await Promise.all([
      index.status(read),
      Promise.all(choices.map(({ folder }) => files.generatedIn(folder))),
    ]);
    const byFolder = new Map(read.map((folder, at) => [folder, statuses[at]]));
    return {
      newFolders: searchesNewFolders(db),
      folders: choices.map(({ folder, projects: names, on, rules }, at) => {
        const status = byFolder.get(folder);
        return {
          folder,
          projects: names,
          on,
          index: status?.state ?? { folder, state: 'off' },
          bytes: status?.bytes ?? 0,
          leftOut: [...rules.leftOut],
          generated: generated[at] ?? [],
        };
      }),
    };
  }

  return {
    handlers: {
      'projectFiles.list': ({ projectId, path }) => files.list(projectId, path),
      'projectFiles.search': ({ projectId, query, sharedOnly }) =>
        files.search(projectId, query, sharedOnly),
      'projectFiles.searchText': ({ projectId, query }) =>
        files.searchText(projectId, query),
      'projectFiles.linkInPage': async ({ projectId, path, pageId, line }) => {
        await files.linkInPage(projectId, path, pageId, line);
        return { pageId };
      },
      'projectFiles.locate': ({ path }) => files.locate(path),
      'projectFiles.searchSettings': () => settings(),
      'projectFiles.setSearchNewFolders': ({ on }) => {
        setSearchesNewFolders(db, on);
        return settings();
      },
      'projectFiles.setFolderSearch': ({ folder, on }) => {
        setFolderSearch(db, folder, on);
        retrack();
        return settings();
      },
      'projectFiles.setLeftOut': (change) => {
        setLeftOut(db, change);
        retrack();
        return settings();
      },
      'projectFiles.setGeneratedSearch': (change) => {
        setGeneratedSearch(db, change);
        retrack();
        return settings();
      },
      'projectFiles.leaveOut': async ({ projectId, path, leftOut }) => {
        const inside = await files.folderInside(projectId, path);
        leaveOutFolder(db, { ...inside, leftOut });
        retrack();
        return {};
      },
      'projectFiles.readAgain': async ({ folder }) => {
        if (!searchedFolders(db).includes(folder))
          throw new RpcError(
            'bad_request',
            'Search inside files is off for that folder.',
          );
        await index.readAgain(folder);
        return settings();
      },
    },
    // The same search as Files, for agents and the assistant.
    agentTools: {
      projectFiles: (projectId, query) => files.searchText(projectId, query),
    },
    close: async () => {
      stopTracking();
      stopTrackingShared();
      await index.close();
    },
  };
}
