import {
  MAX_RUN_PROMPT_CHARS,
  type Page,
  type Project,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { createFolderMenu } from './parts/folder-menu.ts';
import { createLinkPanel } from './parts/link-panel.ts';
import type { FileActions, FoundLine } from './parts/rows.ts';
import { createFileSearch } from './parts/search.ts';
import { createFileTree } from './parts/tree.ts';

export interface FileBrowserOptions {
  api: Pick<AriadneBridge, 'call' | 'openFolder' | 'openProjectFile'>;
  /** The pages of the project shown, for linking a file into one. */
  pages(): readonly Page[];
  openPage(id: string): void;
  /** Opens the projects list, to link folders. */
  editProjects(): void;
  /**
   * Opens a new agent run in the project with `prompt` filled in. Left out,
   * found lines offer no agent.
   */
  askAgent?(projectId: string, prompt: string): void;
  onError(error: unknown): void;
}

export interface FileBrowser {
  /** The home's Files section. */
  readonly element: HTMLElement;
  /** Shows a project's files, reading the open folders again. */
  show(project: Project): void;
  /** Follows a change to the project or its folders; reads only what changed. */
  update(project: Project): void;
  /** Drops answers still on their way, and closes the link panel. */
  hide(): void;
}

/**
 * The prompt a run about a found line begins with: the file and line the
 * way agents name them (`/…/Director.cs:42`), the line as quoted text, then
 * an empty line for the user's question. The user sees and edits it first.
 */
export function linePrompt({ path, line, text }: FoundLine): string {
  // The file's words, without control characters (a lone \r, escapes).
  // eslint-disable-next-line no-control-regex -- control characters are what it removes
  const quoted = text.replace(/[\u0000-\u0008\u000a-\u001f\u007f]/g, ' ');
  const words = quoted.trim().slice(0, 500);
  const head = `${path}:${line}`;
  return `${words ? `${head}, which reads:\n> ${words}` : head}\n\n`.slice(
    0,
    MAX_RUN_PROMPT_CHARS,
  );
}

/**
 * The Files section of a project's home: each linked folder as a tree read
 * as it opens, a field that finds files by name, and for each file a way
 * to open it in its app, show it in its folder or link it into a page. It
 * keeps its own rows, so the home's redraws never touch them.
 */
export function createFileBrowser(options: FileBrowserOptions): FileBrowser {
  const { api, onError } = options;
  let projectId = '';
  const linkPanel = createLinkPanel({
    api,
    projectId: () => projectId,
    pages: () => options.pages(),
    openPage: (id) => options.openPage(id),
    onError,
  });
  const actions: FileActions = {
    open: (path) =>
      void api.openProjectFile({ path, show: false }).catch(onError),
    showInFolder: (path) =>
      void api.openProjectFile({ path, show: true }).catch(onError),
    linkInPage: (path, name, row, line) =>
      linkPanel.open(path, name, row, line),
  };
  const { askAgent } = options;
  if (askAgent)
    actions.askAgent = (found) => askAgent(projectId, linePrompt(found));
  const tree = createFileTree({ api, actions, onError });
  const folderMenu = createFolderMenu({
    api,
    tree,
    projectId: () => projectId,
    onError,
  });
  const search = createFileSearch({
    api,
    actions,
    onActive: (active) => {
      linkPanel.close(false);
      tree.element.hidden = active;
    },
  });

  const none = el('p', {
    className: 'hint',
    textContent: 'No folders linked yet.',
  });
  const linkFolder = button('Link folder…', () => options.editProjects(), {
    className: 'link-folder',
  });
  linkFolder.dataset.focusKey = 'link-folder';
  const element = el(
    'section',
    { className: 'home-section home-files' },
    el('h2', { textContent: 'Files' }),
    none,
    search.field,
    tree.element,
    search.results,
    linkFolder,
    folderMenu.element,
  );

  function draw(project: Project, reload: boolean): void {
    const empty = project.folders.length === 0;
    none.hidden = !empty;
    search.field.hidden = empty;
    if (project.id !== projectId) {
      linkPanel.close(false);
      folderMenu.close();
    }
    projectId = project.id;
    search.setProject(project.id);
    tree.show(project, reload);
  }

  return {
    element,
    show(project) {
      draw(project, true);
      search.refresh();
    },
    update: (project) => draw(project, false),
    hide() {
      linkPanel.close(false);
      folderMenu.close();
      tree.hide();
      search.hide();
    },
  };
}
