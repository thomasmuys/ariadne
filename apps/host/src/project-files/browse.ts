import {
  FILE_LINK_NODE,
  fileNameOf,
  PAGE_CONTENT_FIELD,
  type FolderEntry,
  type FoundFile,
  type GeneratedFolder,
} from '@ariadne/contracts';
import * as Y from 'yjs';
import type {
  FolderIndex,
  TextSearchResult,
} from '../folder-index/folder-index.ts';
import { editPage } from '../page-edit.ts';
import type { PageStore } from '../pages.ts';
import type { SharedFolders } from '../project-context/shared-folder.ts';
import type { ProjectStore } from '../projects.ts';
import { FolderError, locateFile, locateInside } from './inside.ts';
import { NO_RULES, sameRules, type SearchRules } from './left-out.ts';
import { listFolder, whyLeftOut } from './listing.ts';
import { filesOf, matchFiles, type FolderFiles } from './search.ts';

/** How long a folder's file list serves searches before it is read again. */
export const FILES_FRESH_MS = 30_000;
/**
 * How long the shared folder's files are kept for `@` in chats, which
 * should offer a file the moment it is added there.
 */
export const SHARED_FRESH_MS = 1_000;

export interface ProjectFilesOptions {
  projects: Pick<ProjectStore, 'get' | 'list'>;
  pages: PageStore;
  /** The text inside the linked folders. */
  index: Pick<FolderIndex, 'search'>;
  /** The linked folders search inside files reads. */
  searched: () => ReadonlySet<string>;
  /** What search leaves out of each linked folder, by its path; none by default. */
  rules?: () => ReadonlyMap<string, SearchRules>;
  /**
   * Each project's shared folder (#1182), browsed and searched like a
   * linked folder; none when left out.
   */
  shared?: Pick<SharedFolders, 'pathOf' | 'allPaths'>;
  now?: () => number;
}

/** A folder inside a linked folder, and why search leaves it out. */
export interface FolderInside {
  /** The linked folder, as projects keep it. */
  folder: string;
  /** Its path inside the linked folder, with `/`. */
  within: string;
  generated: boolean;
  /** The user's rule that leaves it out, if any. */
  rule: string | undefined;
}

/**
 * The folders projects link, read only: what is in them, files by name, and
 * chips that open a file from a page. It never writes in a linked folder,
 * and answers only for paths inside one, links followed.
 */
export class ProjectFiles {
  readonly #projects: ProjectFilesOptions['projects'];
  readonly #pages: PageStore;
  readonly #index: ProjectFilesOptions['index'];
  readonly #searched: () => ReadonlySet<string>;
  readonly #rules: () => ReadonlyMap<string, SearchRules>;
  readonly #now: () => number;
  readonly #shared: ProjectFilesOptions['shared'];
  /**
   * Each linked folder's files (by its real path), when they were read and
   * under which rules.
   */
  readonly #files = new Map<
    string,
    { at: number; rules: SearchRules; files: Promise<FolderFiles> }
  >();

  constructor(options: ProjectFilesOptions) {
    this.#projects = options.projects;
    this.#pages = options.pages;
    this.#index = options.index;
    this.#searched = options.searched;
    this.#rules = options.rules ?? (() => new Map());
    this.#now = options.now ?? Date.now;
    this.#shared = options.shared;
  }

  /** The project's linked folders, then its shared folder. */
  #foldersOf(projectId: string): string[] {
    const linked = this.#projects
      .get(projectId)
      .folders.map((folder) => folder.path);
    const shared = this.#shared?.pathOf(projectId) ?? null;
    return shared === null ? linked : [...linked, shared];
  }

  #rulesOf(folder: string): SearchRules {
    return this.#rules().get(folder) ?? NO_RULES;
  }

  async list(
    projectId: string,
    path: string,
  ): Promise<{ entries: FolderEntry[]; truncated: boolean }> {
    const at = await locateInside(path, this.#foldersOf(projectId));
    return listFolder(at, this.#rulesOf(at.folder));
  }

  /**
   * A folder inside one of the project's linked folders, for leaving it
   * out of search; refused for a linked folder itself.
   */
  async folderInside(projectId: string, path: string): Promise<FolderInside> {
    const at = await locateInside(path, this.#foldersOf(projectId));
    const why = await whyLeftOut(at, this.#rulesOf(at.folder));
    if (why.within === '')
      throw new FolderError(
        'Switch a linked folder off in Settings › Data › Folder search instead.',
      );
    return { folder: at.folder, ...why };
  }

  /**
   * The generated folders found in a linked folder, none while it can't be
   * read. The last listing serves whatever rules it was read under, so a
   * change in Settings never waits for the whole folder to be read again;
   * whether each is searched comes from the rules as they are now.
   */
  async generatedIn(folder: string): Promise<GeneratedFolder[]> {
    try {
      const { realFolder } = await locateInside(folder, [folder]);
      const listed = await (this.#files.get(realFolder)?.files ??
        this.#filesIn(realFolder, folder));
      const searched = new Set(
        this.#rulesOf(folder).searched.map((path) => path.toLowerCase()),
      );
      return listed.leftOut.generated().map((found) => ({
        ...found,
        searched: searched.has(found.within.toLowerCase()),
      }));
    } catch {
      // A folder that is gone lists nothing; Settings says it can't be read.
      return [];
    }
  }

  /**
   * Files of the project's linked and shared folders whose names match
   * `query`; with `sharedOnly`, of its shared folder alone.
   */
  async search(
    projectId: string,
    query: string,
    sharedOnly = false,
  ): Promise<{ files: FoundFile[]; truncated: boolean }> {
    const project = this.#projects.get(projectId);
    const shared = this.#shared?.pathOf(projectId) ?? null;
    const folders = [
      ...(sharedOnly
        ? []
        : project.folders.filter((folder) => !folder.missing)),
      ...(shared === null ? [] : [{ path: shared }]),
    ];
    const listed = await Promise.all(
      folders.map(async ({ path }) => {
        try {
          const { realFolder } = await locateInside(path, [path]);
          const { files, cut } = await this.#filesIn(
            realFolder,
            path,
            sharedOnly ? SHARED_FRESH_MS : FILES_FRESH_MS,
          );
          return { folder: path, files, cut };
        } catch {
          // A folder that is gone or hangs leaves the others searchable.
          return { folder: path, files: [], cut: true };
        }
      }),
    );
    const { files, more } = matchFiles(listed, query);
    return { files, truncated: more || listed.some((each) => each.cut) };
  }

  /**
   * Lines inside the files of the project's linked folders that hold
   * `query`. Folders switched off in Settings are not searched and say so.
   */
  async searchText(
    projectId: string,
    query: string,
  ): Promise<TextSearchResult> {
    const folders = this.#foldersOf(projectId);
    const on = this.#searched();
    const searched = folders.filter((folder) => on.has(folder));
    const found =
      searched.length > 0
        ? await this.#index.search(searched, query)
        : { hits: [], truncated: false, folders: [] };
    const states = new Map(found.folders.map((each) => [each.folder, each]));
    return {
      ...found,
      folders: folders.map(
        (folder) => states.get(folder) ?? { folder, state: 'off' },
      ),
    };
  }

  /**
   * A linked folder's files, read again once they are `freshMs` old or its
   * rules changed.
   */
  #filesIn(
    realFolder: string,
    folder: string,
    freshMs = FILES_FRESH_MS,
  ): Promise<FolderFiles> {
    const rules = this.#rulesOf(folder);
    const kept = this.#files.get(realFolder);
    if (kept && this.#now() - kept.at < freshMs && sameRules(kept.rules, rules))
      return kept.files;
    const files = filesOf(realFolder, rules);
    this.#files.set(realFolder, { at: this.#now(), rules, files });
    // A failed read is not kept.
    files.catch(() => {
      if (this.#files.get(realFolder)?.files === files)
        this.#files.delete(realFolder);
    });
    return files;
  }

  /**
   * Where a file or folder some project links or shares really is, and
   * whether it can run as a program (a folder always counts as one, so it
   * is only shown), for the app to open or show it.
   */
  async locate(path: string): Promise<{ path: string; executable: boolean }> {
    const folders = [
      ...this.#projects
        .list()
        .flatMap((project) => project.folders.map((folder) => folder.path)),
      ...(this.#shared?.allPaths() ?? []),
    ];
    const { real, executable } = await locateFile(path, folders, {
      folders: true,
    });
    return { path: real, executable };
  }

  /**
   * Adds a chip that opens the file to the end of the page, pointing at
   * `line` when given.
   */
  async linkInPage(
    projectId: string,
    path: string,
    pageId: string,
    line?: number,
  ): Promise<void> {
    const file = await locateFile(path, this.#foldersOf(projectId));
    // The line is kept as a number, as the editor keeps it.
    const chip = new Y.XmlElement<Record<string, string | number>>(
      FILE_LINK_NODE,
    );
    chip.setAttribute('path', file.path);
    chip.setAttribute('title', fileNameOf(file.path));
    if (line !== undefined) chip.setAttribute('line', line);
    const paragraph = new Y.XmlElement('paragraph');
    paragraph.insert(0, [chip as Y.XmlElement]);
    // The user's own edit: every client hears of it, the asking one too.
    editPage(this.#pages, pageId, (doc) => {
      const content = doc.getXmlFragment(PAGE_CONTENT_FIELD);
      content.insert(content.length, [paragraph]);
    });
  }
}
