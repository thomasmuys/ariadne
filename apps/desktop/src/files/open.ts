import { FILE_PART_BYTES, FileId } from '@ariadne/contracts';
import { join } from 'node:path';
import { z } from 'zod';
import type { StoredFiles } from './serve.ts';

/** What a window sends to open a file block's file. */
const FileRequest = z.object({ id: FileId, name: z.string().max(1000) });

/** What opening a stored file needs from the computer. */
export interface OpenFileDeps {
  files: StoredFiles;
  /** The folder opened files are written to, one subfolder per file. */
  folder: string;
  /** The size of the file at `path`, or undefined when there is none. */
  sizeOf: (path: string) => Promise<number | undefined>;
  /** Writes `parts` to `path` (creating its folder), replacing any file. */
  write: (path: string, parts: Uint8Array[]) => Promise<void>;
  /** Opens `path` with its default app; resolves to an error message or ''. */
  openPath: (path: string) => Promise<string>;
  /** Shows `path` selected in its folder, without opening it. */
  showItemInFolder: (path: string) => void;
}

/**
 * Types that run rather than open: programs, scripts, shortcuts and
 * installers, as browsers warn about them. A page can hold any file, and a
 * file can come from an agent or the web, so these are only shown in their
 * folder; the user decides there.
 */
const RUNNABLE = new Set([
  // Windows, and disk images that mount without the download mark
  'ade',
  'adp',
  'appinstaller',
  'chm',
  'diagcab',
  'hlp',
  'img',
  'iso',
  'library-ms',
  'mde',
  'msh',
  'msh1',
  'msh2',
  'mshxml',
  'ps1xml',
  'ps2',
  'psc1',
  'search-ms',
  'vhd',
  'vhdx',
  'website',
  'xll',
  'appref-ms',
  'application',
  'bat',
  'cmd',
  'com',
  'cpl',
  'exe',
  'gadget',
  'hta',
  'inf',
  'ins',
  'jar',
  'js',
  'jse',
  'lnk',
  'msc',
  'msi',
  'msix',
  'msp',
  'mst',
  'appx',
  'pif',
  'ps1',
  'psm1',
  'reg',
  'scf',
  'scr',
  'settingcontent-ms',
  'url',
  'vb',
  'vbe',
  'vbs',
  'ws',
  'wsc',
  'wsf',
  'wsh',
  // macOS
  'fileloc',
  'inetloc',
  'webloc',
  'app',
  'command',
  'dmg',
  'pkg',
  'mpkg',
  'terminal',
  'tool',
  'workflow',
  'scpt',
  'action',
  'definition',
  // Linux and cross-platform scripts
  'appimage',
  'bin',
  'desktop',
  'deb',
  'rpm',
  'run',
  'sh',
  'bash',
  'csh',
  'ksh',
  'zsh',
  'py',
  'pyw',
  'pl',
  'rb',
  'php',
]);

/** True for a file name the computer would run rather than open. */
export function isRunnable(name: string): boolean {
  const dot = name.lastIndexOf('.');
  return dot >= 0 && RUNNABLE.has(name.slice(dot + 1).toLowerCase());
}

/** Names Windows keeps for devices, whatever the extension. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/**
 * A file name that is safe to write in a folder of ours on any system: no
 * folders, no characters Windows refuses, no device names, not too long.
 */
export function safeFileName(name: string): string {
  let safe = name
    // eslint-disable-next-line no-control-regex -- control characters are what this removes
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_')
    .replace(/[. ]+$/, '')
    .trim();
  if (RESERVED.test(safe)) safe = `_${safe}`;
  if (safe.length > 120) {
    const dot = safe.lastIndexOf('.');
    const extension = dot > 0 && safe.length - dot <= 16 ? safe.slice(dot) : '';
    safe = safe.slice(0, 120 - extension.length) + extension;
  }
  return safe.replace(/^\.+/, '') || 'file';
}

/** Reads a whole stored file from the host, part by part. */
async function readAll(files: StoredFiles, id: FileId): Promise<Uint8Array[]> {
  const parts: Uint8Array[] = [];
  let offset = 0;
  let size = 1;
  while (offset < size) {
    const part = await files.read(id, offset, FILE_PART_BYTES);
    size = part.size;
    // Every pass must move on, whatever the host answers.
    if (part.data.length === 0) throw new Error('The stored file ended early');
    parts.push(part.data);
    offset += part.data.length;
  }
  return parts;
}

/**
 * Opens a file a page holds with the computer's own app: writes a copy
 * under the file's name to a folder of ours, then opens it, or only shows
 * it in its folder when it would run. A copy already there is reused, since
 * a stored file never changes.
 */
export async function openStoredFile(
  file: unknown,
  deps: OpenFileDeps,
): Promise<void> {
  const parsed = FileRequest.safeParse(file);
  if (!parsed.success) throw new Error('Not a stored file');
  const { id, name } = parsed.data;
  const path = join(deps.folder, id, safeFileName(name));
  const { size } = await deps.files.info(id);
  if ((await deps.sizeOf(path)) !== size) {
    await deps.write(path, await readAll(deps.files, id));
  }
  if (isRunnable(path)) {
    deps.showItemInFolder(path);
    return;
  }
  const failure = await deps.openPath(path);
  if (failure) throw new Error(`Could not open ${name}: ${failure}`);
}
