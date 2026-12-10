import { FILE_LINK_NODE, FolderPath } from '@ariadne/contracts';
import { linkChipNode } from './link-chip.ts';

/**
 * A link to a file in a project's linked folder, shown as a chip with the
 * file's name. It keeps the file's absolute `path`; the app opens it only
 * while that path is inside a folder some project links.
 */
export const FileLink = linkChipNode({
  name: FILE_LINK_NODE,
  idAttribute: 'path',
  dataAttribute: 'file-link',
  className: 'page-link file-link',
  valid: (path): path is string => FolderPath.safeParse(path).success,
  goneText: 'File',
  goneTitle: 'This file is not in a project folder',
  openTitle: 'Open in its app',
  kindLabel: 'file',
});
