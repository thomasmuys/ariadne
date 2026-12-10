import { z } from 'zod';
import { isRunnable } from '../browser-tabs/download-files.ts';

const Request = z.object({
  path: z.string().min(1).max(4096),
  show: z.boolean(),
});

/** What opening a project's file needs from the host and the computer. */
export interface OpenProjectFileDeps {
  /**
   * Where the file really is; the host refuses anything that is not a file
   * inside some project's linked folder.
   */
  locate: (path: string) => Promise<string>;
  /** Opens `path` with its default app; resolves to an error message or ''. */
  openPath: (path: string) => Promise<string>;
  /** Shows `path` selected in its folder, without opening it. */
  showItemInFolder: (path: string) => void;
}

/**
 * Opens a file in a project's linked folder with the computer's own app, or
 * shows it in its folder. Only files the host finds inside a linked folder
 * can be opened, so a window can't open (and so run) any file on disk, and
 * a program or script is only ever shown, never started.
 */
export async function openProjectFile(
  request: unknown,
  deps: OpenProjectFileDeps,
): Promise<void> {
  const parsed = Request.safeParse(request);
  if (!parsed.success) throw new Error('Not a file in a project');
  const { path, show } = parsed.data;
  const real = await deps.locate(path);
  if (show || isRunnable(real)) {
    deps.showItemInFolder(real);
    return;
  }
  const failure = await deps.openPath(real);
  if (failure) throw new Error(`Could not open ${path}: ${failure}`);
}
