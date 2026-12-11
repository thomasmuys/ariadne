import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/*
 * A window may hold frames of the app's own files only for drawing
 * diagrams (renderer/diagrams/diagram-frame.html): its policy lets frames
 * load from `'self'`, which for a window loaded from a file is every file.
 */

/** Whether a frame in a window loaded from `dir` may go to `url`. */
export function frameMayOpen(url: string, dir: string): boolean {
  if (!url.startsWith('file:')) return true;
  return url === pathToFileURL(join(dir, 'diagram-frame.html')).href;
}
