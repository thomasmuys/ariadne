import {
  MAX_FOLDER_ENTRIES,
  MAX_SHARED_TEXT_CHARS,
  sizeLabel,
  sniffImageType,
  type SharedEntry,
  type SharedListing,
} from '@ariadne/contracts';
import { createHash } from 'node:crypto';
import type { Dirent, Stats } from 'node:fs';
import {
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rmdir,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  resolve,
} from 'node:path';
import type { SharedFolders } from '../project-context/shared-folder.ts';
import { addedAt } from '../project-context/shared-folder.ts';
import {
  FolderError,
  locateInside,
  timed,
  type Located,
} from '../project-files/inside.ts';
import { isInside } from '../projects.ts';
import { freeName } from './names.ts';

/** Files a file manager keeps for itself, never listed. */
const SYSTEM_FILES = new Set(['.ds_store', 'desktop.ini', 'thumbs.db']);
/** Most files and folders one drop copies in. */
const MAX_COPIED_ITEMS = 20_000;
/** Version-control folders: never listed. */
const HIDDEN_FOLDERS = new Set(['.git', '.hg', '.svn']);

const byName = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

/** Folders first, then files, each by name as people sort them. */
function compare(a: SharedEntry, b: SharedEntry): number {
  if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
  return byName.compare(a.name, b.name);
}

/** As `compare`, before a stat: a link counts as a file until then. */
function compareDirents(a: Dirent, b: Dirent): number {
  if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
  return byName.compare(a.name, b.name);
}

/** Whether a file manager would hide `dirent` from a list. */
function hidden(dirent: Dirent): boolean {
  const name = dirent.name.toLowerCase();
  return (
    SYSTEM_FILES.has(name) || (dirent.isDirectory() && HIDDEN_FOLDERS.has(name))
  );
}

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** A short hash of a file's bytes, to tell whether it changed since. */
const bytesHash = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('base64url');

/** The error's code, such as `ENOENT`, when it has one. */
const codeOf = (error: unknown): unknown =>
  error instanceof Error && 'code' in error ? error.code : undefined;

/** What a project's shared files feature needs to tell the windows. */
export interface SharedFilesOptions {
  folders: Pick<SharedFolders, 'pathOf' | 'seenAt' | 'deletes'>;
  /** Something in the project's shared folder changed; `error` when a copy failed. */
  changed: (projectId: string, error?: string) => void;
}

/**
 * The files in projects' shared folders (#1182), for the list on a
 * project's home: what is in a folder, and new folder, rename, add from the
 * computer or a pasted picture, and delete with Undo. Every path asked
 * about must be inside the project's shared folder, links followed, so a
 * window can't reach any other file through it. Nothing here deletes a
 * file: Delete only hides it until main moves it to the system trash.
 */
export class SharedFiles {
  readonly #folders: SharedFilesOptions['folders'];
  readonly #changed: SharedFilesOptions['changed'];
  /** Copies still running, so the host can let them end before it stops. */
  readonly #copies = new Set<Promise<void>>();
  #closing = false;

  constructor({ folders, changed }: SharedFilesOptions) {
    this.#folders = folders;
    this.#changed = changed;
  }

  /** The project's shared folder, refused when it has none. */
  #root(projectId: string): string {
    const root = this.#folders.pathOf(projectId);
    if (root === null)
      throw new FolderError('This project has no shared folder yet.');
    return root;
  }

  /** `path` inside the project's shared folder; the folder itself without one. */
  #locate(projectId: string, path?: string): Promise<Located> {
    const root = this.#root(projectId);
    return locateInside(path ?? root, [root]);
  }

  /** A file or folder inside the shared folder, never the folder itself. */
  async #item(projectId: string, path: string): Promise<Located> {
    const at = await this.#locate(projectId, path);
    if (at.real === at.realFolder)
      throw new FolderError('That is the shared folder itself.');
    return at;
  }

  /** A folder inside the shared folder (or the folder itself) to add to. */
  async #folder(projectId: string, path: string): Promise<Located> {
    const at = await this.#locate(projectId, path);
    const info = await timed(stat(at.real), at.path);
    if (!info.isDirectory())
      throw new FolderError(`${at.path} is not a folder.`);
    return at;
  }

  async list(projectId: string, path?: string): Promise<SharedListing> {
    const at = await this.#locate(projectId, path);
    const since = this.#folders.seenAt(projectId);
    const dirents = await timed(
      readdir(at.real, { withFileTypes: true }),
      at.path,
    );
    const hides = this.#folders.deletes.hiddenIn(projectId);
    // Sorted and cut before any stat, so a huge folder costs one read.
    const shown = dirents
      .filter(
        (dirent) => !hidden(dirent) && !hides.has(join(at.path, dirent.name)),
      )
      .sort(compareDirents);
    const found = await Promise.all(
      shown
        .slice(0, MAX_FOLDER_ENTRIES)
        .map((dirent) => this.#entry(at, dirent, since)),
    );
    const entries = found
      .filter((entry): entry is SharedEntry => entry !== undefined)
      .sort(compare);
    return {
      projectId,
      root: at.folder,
      path: at.path,
      entries,
      truncated: shown.length > MAX_FOLDER_ENTRIES,
    };
  }

  /** One entry of a folder; undefined for what is neither file nor folder, or leads out. */
  async #entry(
    at: Located,
    dirent: Dirent,
    since: number | null,
  ): Promise<SharedEntry | undefined> {
    const path = join(at.path, dirent.name);
    const real = join(at.real, dirent.name);
    let info: Stats;
    try {
      info = await timed(lstat(real), path);
      if (info.isSymbolicLink()) {
        const target = await timed(realpath(real), path);
        if (!isInside(target, at.realFolder)) return undefined;
        info = await timed(stat(target), path);
      }
    } catch {
      return undefined; // Gone since the folder was read, or unreadable.
    }
    const kind = info.isDirectory()
      ? 'folder'
      : info.isFile()
        ? 'file'
        : undefined;
    if (!kind) return undefined;
    const added = addedAt(info);
    return {
      name: dirent.name,
      path,
      kind,
      ...(kind === 'file' ? { size: info.size } : {}),
      addedAt: new Date(added).toISOString(),
      new: since !== null && added > since,
    };
  }

  async newFolder(
    projectId: string,
    parent: string,
    name: string,
  ): Promise<string> {
    const at = await this.#folder(projectId, parent);
    const free = await freeName({ folder: at.real, name, isFolder: true });
    await mkdir(join(at.real, free)).catch((error: unknown) => {
      throw new FolderError(`Could not make the folder: ${message(error)}`);
    });
    this.#changed(projectId);
    return join(at.path, free);
  }

  async rename(projectId: string, path: string, name: string): Promise<string> {
    const at = await this.#item(projectId, path);
    // The entry itself, so a link is renamed rather than what it leads to.
    const parent = (await this.#locate(projectId, dirname(at.path))).real;
    const from = join(parent, basename(at.path));
    const target = join(parent, name);
    if (basename(at.path) === name) return at.path;
    const there = await lstat(target).catch(() => undefined);
    // A case-only rename on a disk that ignores case finds the file itself.
    const self = await lstat(from);
    if (there && !(there.ino === self.ino && there.dev === self.dev))
      throw new FolderError(`There is already a “${name}” in that folder.`);
    await rename(from, target).catch((error: unknown) => {
      throw new FolderError(`Could not rename it: ${message(error)}`);
    });
    this.#changed(projectId);
    return join(dirname(at.path), name);
  }

  /**
   * Starts copying `sources` into `folder` under free names and answers with
   * where each goes. The copies go on after the answer; `changed` reports
   * the end, with the error if one failed.
   */
  async copyIn(
    projectId: string,
    folder: string,
    sources: readonly string[],
  ): Promise<string[]> {
    const at = await this.#folder(projectId, folder);
    const reserved = new Set<string>();
    const planned: { source: string; target: string; shown: string }[] = [];
    for (const asked of sources) {
      if (!isAbsolute(asked))
        throw new FolderError('A path needs to be absolute.');
      const source = resolve(asked);
      const info = await timed(stat(source), source).catch(() => {
        throw new FolderError(`${source} is not on this computer.`);
      });
      if (info.isDirectory() && isInside(at.real, await realpath(source)))
        throw new FolderError(
          `${basename(source)} can’t be copied into itself.`,
        );
      const name = await freeName({
        folder: at.real,
        name: basename(source),
        isFolder: info.isDirectory(),
        reserved,
      });
      planned.push({
        source,
        target: join(at.real, name),
        shown: join(at.path, name),
      });
    }
    let copied = 0;
    const filter = () => {
      if (this.#closing) throw new FolderError('Ariadne stopped.');
      if ((copied += 1) > MAX_COPIED_ITEMS)
        throw new FolderError(
          `That is more than ${MAX_COPIED_ITEMS.toLocaleString('en')} files; copy it in your file manager.`,
        );
      return true;
    };
    const copying = Promise.all(
      planned.map(({ source, target }) =>
        cp(source, target, {
          recursive: true,
          errorOnExist: true,
          force: false,
          // A link copied as a link could lead out of the shared folder.
          dereference: true,
          filter,
        }),
      ),
    ).then(
      () => this.#changed(projectId),
      (error: unknown) =>
        this.#changed(
          projectId,
          `Could not copy every file: ${message(error)}`,
        ),
    );
    this.#copies.add(copying);
    void copying.finally(() => this.#copies.delete(copying));
    return planned.map(({ shown }) => shown);
  }

  /** Saves a pasted picture as `name`, with the extension its bytes call for. */
  async savePicture(options: {
    projectId: string;
    folder: string;
    name: string;
    data: string;
  }): Promise<string> {
    const { projectId } = options;
    const at = await this.#folder(projectId, options.folder);
    const bytes = Buffer.from(options.data, 'base64');
    const type = sniffImageType(bytes);
    if (!type) throw new FolderError('That is not a picture Ariadne can save.');
    const ext = `.${type.slice('image/'.length).replace('jpeg', 'jpg')}`;
    const stem = options.name.slice(
      0,
      options.name.length - extname(options.name).length,
    );
    const name = await freeName({
      folder: at.real,
      name: `${stem || 'Picture'}${ext}`,
      isFolder: false,
    });
    await writeFile(join(at.real, name), bytes, { flag: 'wx' }).catch(
      (error: unknown) => {
        throw new FolderError(`Could not save the picture: ${message(error)}`);
      },
    );
    this.#changed(projectId);
    return join(at.path, name);
  }

  /**
   * A file's bytes, refused when it is a folder or larger than `most`
   * bytes (`what` names the kind, such as `files`, in the refusal).
   */
  async read(
    projectId: string,
    path: string,
    { most, what }: { most: number; what: string },
  ): Promise<{ path: string; name: string; bytes: Uint8Array }> {
    const at = await this.#item(projectId, path);
    if (this.#folders.deletes.hiddenIn(projectId).has(at.path))
      throw new FolderError(
        `${basename(at.path)} is being moved to the trash.`,
      );
    const info = await timed(stat(at.real), at.path);
    if (!info.isFile()) throw new FolderError(`${at.path} is not a file.`);
    const tooLarge = new FolderError(
      `${basename(at.path)} is too large: ${what} up to ${sizeLabel(most)} can be read.`,
    );
    if (info.size > most) throw tooLarge;
    const bytes = await timed(readFile(at.real), at.path);
    // It may have grown between the two looks.
    if (bytes.length > most) throw tooLarge;
    return { path: at.path, name: basename(at.path), bytes };
  }

  /**
   * Writes a new text file `name` (or `name 2`…) in `folder`; never over a
   * file that is there. Answers with where it went and its bytes' hash.
   */
  async addText(options: {
    projectId: string;
    folder: string;
    name: string;
    text: string;
  }): Promise<{ path: string; hash: string }> {
    const { projectId, text } = options;
    const at = await this.#folder(projectId, options.folder);
    const name = await freeName({
      folder: at.real,
      name: options.name,
      isFolder: false,
    });
    const bytes = Buffer.from(text, 'utf8');
    await writeFile(join(at.real, name), bytes, { flag: 'wx' }).catch(
      (error: unknown) => {
        throw new FolderError(`Could not write the file: ${message(error)}`);
      },
    );
    this.#changed(projectId);
    return { path: join(at.path, name), hash: bytesHash(bytes) };
  }

  /**
   * Takes back a file `addText` wrote: deletes it while it still holds what
   * was written. Already gone is as good as taken back.
   */
  async removeAdded(
    projectId: string,
    path: string,
    hash: string,
  ): Promise<void> {
    const at = await this.#undoable(projectId, path);
    if (!at) return;
    const info = await timed(stat(at.real), at.path);
    // Larger than anything written: changed, without reading it all.
    const written =
      info.isFile() && info.size <= MAX_SHARED_TEXT_CHARS * 4
        ? await timed(readFile(at.real), at.path)
        : undefined;
    if (!written || bytesHash(written) !== hash)
      throw new FolderError(
        `${basename(at.path)} was changed since. Delete it in Shared files instead`,
      );
    await timed(unlink(at.real), at.path);
    this.#changed(projectId);
  }

  /**
   * What an Undo takes back, or undefined when it is gone from a shared
   * folder that is still there (as good as taken back). Anything else (no
   * shared folder, a drive that doesn't answer, a file being moved to the
   * trash) is refused, so the Undo can be tried again.
   */
  async #undoable(
    projectId: string,
    path: string,
  ): Promise<Located | undefined> {
    const root = this.#root(projectId);
    if (this.#folders.deletes.hiddenIn(projectId).has(path))
      throw new FolderError(
        `${basename(path)} is being moved to the trash. Undo that Delete first`,
      );
    try {
      return await this.#item(projectId, path);
    } catch (error) {
      if (!isInside(path, root)) throw error;
      await timed(stat(root), root);
      const gone = await lstat(path).then(
        () => false,
        (missing: unknown) => codeOf(missing) === 'ENOENT',
      );
      if (gone) return undefined;
      throw error;
    }
  }

  /** Takes back a folder `newFolder` made, while nothing was put in it. */
  async removeEmptyFolder(projectId: string, path: string): Promise<void> {
    const at = await this.#undoable(projectId, path);
    if (!at) return;
    try {
      await rmdir(at.real);
    } catch (error) {
      if (codeOf(error) === 'ENOENT') return;
      if (codeOf(error) === 'ENOTEMPTY' || codeOf(error) === 'EEXIST')
        throw new FolderError(
          `something was put in ${basename(at.path)} since. Delete it in Shared files instead`,
        );
      throw new FolderError(`Could not remove the folder: ${message(error)}`);
    }
    this.#changed(projectId);
  }

  /** Hides `paths` until main moves them to the trash; the token undoes it. */
  async delete(projectId: string, paths: readonly string[]): Promise<string> {
    const located = await Promise.all(
      paths.map((path) => this.#item(projectId, path)),
    );
    const token = this.#folders.deletes.add(
      projectId,
      located.map((at) => at.path),
    );
    this.#changed(projectId);
    return token;
  }

  undoDelete(token: string): void {
    const projectId = this.#folders.deletes.undo(token);
    if (projectId === undefined)
      throw new FolderError('Those files are in the trash already.');
    this.#changed(projectId);
  }

  /**
   * A Delete's files, for main to move to the trash. Each one's folder is
   * checked again, since a link may have taken a folder's place since.
   */
  async takeDeleted(token: string): Promise<string[]> {
    const taken = this.#folders.deletes.take(token);
    if (!taken)
      throw new FolderError(
        'Ariadne restarted before the files went to the trash, so they stayed.',
      );
    const root = this.#folders.pathOf(taken.projectId);
    if (root === null) return [];
    const inside = await Promise.all(
      taken.paths.map((path) =>
        locateInside(dirname(path), [root]).then(
          () => true,
          () => false,
        ),
      ),
    );
    const paths = taken.paths.filter((_, at) => inside[at]);
    const left = taken.paths.filter((_, at) => !inside[at]);
    if (left.length > 0) this.#folders.deletes.release(left);
    return paths;
  }

  trashFailed(paths: readonly string[]): void {
    // The window that asked says why; the others only show them again.
    for (const projectId of this.#folders.deletes.release(paths))
      this.#changed(projectId);
  }

  /** Stops copies under way at their next file, before the host stops. */
  async close(): Promise<void> {
    this.#closing = true;
    await Promise.allSettled([...this.#copies]);
  }
}
