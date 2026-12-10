import type { RendererIpc } from '../bridge-ipc.ts';

/** Opens a file in a project's linked folder, or shows it in its folder. */
export const OPEN_PROJECT_FILE_CHANNEL = 'ariadne:open-project-file';

/** What a window asks to do with a file in a project's folder. */
export interface ProjectFileRequest {
  path: string;
  /** Show it selected in the file manager instead of opening it. */
  show: boolean;
}

/** What only main can do with the files projects link: hand one to the computer. */
export interface ProjectFilesApi {
  /**
   * Opens a file some project's folder holds with its default app, or shows
   * it in its folder when it is a program or script, or `show` is set.
   */
  openProjectFile(request: ProjectFileRequest): Promise<void>;
}

export function projectFilesApi(ipc: RendererIpc): ProjectFilesApi {
  return {
    openProjectFile: (request) =>
      ipc.invoke(OPEN_PROJECT_FILE_CHANNEL, request) as Promise<void>,
  };
}
