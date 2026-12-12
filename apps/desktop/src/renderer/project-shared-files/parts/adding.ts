import { MAX_ADDED_FILES, MAX_FILE_BYTES, sizeLabel } from '@ariadne/contracts';
import { toBase64 } from '@ariadne/editor';
import type { AriadneBridge } from '../../../ipc.ts';
import { pictureName } from '../list-state.ts';

/** What adding files to the shared folder needs of the window. */
export interface AddingOptions {
  api: Pick<AriadneBridge, 'call' | 'pathForFile'>;
  /** The project and folder files land in now. */
  target(): { projectId: string; folder: string } | undefined;
  /** Says what came in, or what went wrong. */
  done(text: string, added: readonly string[]): void;
  onError(error: unknown): void;
}

/** Files a drop or paste brought: those on disk, and pictures without a file. */
interface Brought {
  paths: string[];
  pictures: File[];
}

/** Sorts files into those with a place on disk and pictures held only in memory. */
function sort(
  files: readonly File[],
  pathFor: (file: File) => string,
): Brought {
  const brought: Brought = { paths: [], pictures: [] };
  for (const file of files) {
    const path = pathFor(file);
    if (path) brought.paths.push(path);
    else if (file.type.startsWith('image/')) brought.pictures.push(file);
  }
  return brought;
}

/** Whether a drag carries files from outside the window. */
const carriesFiles = (event: DragEvent): boolean =>
  event.dataTransfer?.types.includes('Files') === true;

/**
 * Adding to the shared folder from the computer: files and folders dropped
 * on the list or pasted into it are copied in, and a pasted screenshot is
 * saved as a picture. Names already taken get ` 2`, ` 3`…
 */
function createAdding({ api, target, done, onError }: AddingOptions): {
  /** Adds what a drop or paste brought; false when it brought no files. */
  add(files: readonly File[]): boolean;
} {
  async function savePicture(
    to: { projectId: string; folder: string },
    picture: File,
  ): Promise<string> {
    if (picture.size > MAX_FILE_BYTES)
      throw new Error(
        `Pasted pictures up to ${sizeLabel(MAX_FILE_BYTES)} can be saved, and this one is ${sizeLabel(picture.size)}. Save it as a file, then drop the file here.`,
      );
    const data = toBase64(new Uint8Array(await picture.arrayBuffer()));
    const { path } = await api.call('sharedFiles.savePicture', {
      ...to,
      name: pictureName(),
      data,
    });
    return path;
  }

  async function addAll(
    to: { projectId: string; folder: string },
    brought: Brought,
  ): Promise<void> {
    const added: string[] = [];
    if (brought.paths.length > 0) {
      const { paths } = await api.call('sharedFiles.copyIn', {
        ...to,
        paths: brought.paths.slice(0, MAX_ADDED_FILES),
      });
      added.push(...paths);
    }
    for (const picture of brought.pictures)
      added.push(await savePicture(to, picture));
    const left = brought.paths.length - MAX_ADDED_FILES;
    done(
      left > 0
        ? `Added ${MAX_ADDED_FILES} files; drop the other ${left} in a second go.`
        : '',
      added,
    );
  }

  return {
    add(files) {
      const brought = sort(files, (file) => api.pathForFile(file));
      if (brought.paths.length === 0 && brought.pictures.length === 0)
        return false;
      const to = target();
      if (!to) return false;
      addAll(to, brought).catch(onError);
      return true;
    },
  };
}

/**
 * Drops and pastes of files on `body` are added, while a folder is listed
 * to add them to; `dropping` marks the body while files hover over it.
 */
export function listenForFiles(
  body: HTMLElement,
  options: AddingOptions,
): void {
  const adding = createAdding(options);
  const ready = () => options.target() !== undefined;
  body.addEventListener('dragover', (event) => {
    if (!carriesFiles(event) || !ready()) return;
    event.preventDefault();
    body.classList.add('dropping');
  });
  body.addEventListener('dragleave', (event) => {
    if (!body.contains(event.relatedTarget as Node | null))
      body.classList.remove('dropping');
  });
  body.addEventListener('drop', (event) => {
    body.classList.remove('dropping');
    if (!carriesFiles(event)) return;
    event.preventDefault();
    adding.add([...(event.dataTransfer?.files ?? [])]);
  });
  body.addEventListener('paste', (event) => {
    if ((event.target as HTMLElement).closest('input')) return;
    if (adding.add([...(event.clipboardData?.files ?? [])]))
      event.preventDefault();
  });
}
