/**
 * Names for downloaded files: safe on every system, never over an existing
 * file, and which ones the app won't open with a click. Pure, so the rules
 * are tested on their own.
 */

/** Longest file name kept, in characters; most file systems allow 255 bytes. */
export const MAX_FILE_NAME = 120;
/** Used when a page gives no usable name. */
const FALLBACK_NAME = 'download';
/** Most numbered names tried before a name gets the time instead. */
const MAX_NUMBERED = 999;

/** Names Windows keeps for devices, with or without an extension. */
const WINDOWS_DEVICES = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/**
 * File types that run code when opened: programs, installers, scripts,
 * shortcuts and disk images. Open only shows these in their folder.
 */
const RUNNABLE = new Set([
  'action',
  'ade',
  'adp',
  'app',
  'appimage',
  'appinstaller',
  'application',
  'appref-ms',
  'appx',
  'bash',
  'bat',
  'bin',
  'chm',
  'cmd',
  'com',
  'command',
  'cpl',
  'csh',
  'deb',
  'definition',
  'desktop',
  'diagcab',
  'dmg',
  'exe',
  'fileloc',
  'gadget',
  'hlp',
  'hta',
  'img',
  'inetloc',
  'inf',
  'ins',
  'iso',
  'jar',
  'jnlp',
  'js',
  'jse',
  'ksh',
  'library-ms',
  'lnk',
  'mde',
  'mpkg',
  'msc',
  'msh',
  'msh1',
  'msh2',
  'mshxml',
  'msi',
  'msix',
  'msp',
  'mst',
  'php',
  'pif',
  'pkg',
  'pl',
  'ps1',
  'ps1xml',
  'ps2',
  'psc1',
  'psm1',
  'py',
  'pyw',
  'rb',
  'reg',
  'rpm',
  'run',
  'scf',
  'scpt',
  'scr',
  'search-ms',
  'searchconnector-ms',
  'settingcontent-ms',
  'sh',
  'terminal',
  'tool',
  'url',
  'vb',
  'vbe',
  'vbs',
  'vhd',
  'vhdx',
  'webloc',
  'website',
  'workflow',
  'ws',
  'wsc',
  'wsf',
  'wsh',
  'xll',
  'zsh',
]);

/** A name split before its extension: `.tar.gz` counts as one. */
function splitName(name: string): { stem: string; extension: string } {
  const double = /\.tar\.[a-z0-9]+$/i.exec(name);
  const dot = double ? double.index : name.lastIndexOf('.');
  // A leading dot (".env") starts the name, not an extension.
  if (dot <= 0) return { stem: name, extension: '' };
  return { stem: name.slice(0, dot), extension: name.slice(dot) };
}

/**
 * A page's suggested name as a file name every system takes: no folders,
 * no characters Windows refuses, not a device name, not too long.
 */
export function safeFileName(suggested: string): string {
  let name = '';
  for (const char of suggested) {
    // Control characters and those Windows refuses in names.
    name += char < ' ' || '/\\:*?"<>|\u007f'.includes(char) ? '_' : char;
  }
  // Windows drops trailing dots and spaces, which would change the name.
  name = name.trim().replace(/[. ]+$/, '');
  if (!name || /^\.+$/.test(name)) return FALLBACK_NAME;
  if (WINDOWS_DEVICES.test(name)) name = `_${name}`;
  const chars = [...name];
  if (chars.length <= MAX_FILE_NAME) return name;
  const { stem, extension } = splitName(name);
  const kept = [...extension].length < 20 ? extension : '';
  return [...stem].slice(0, MAX_FILE_NAME - [...kept].length).join('') + kept;
}

/**
 * The first of `name`, `name (1)`, `name (2)` and so on that `taken` says
 * is free, so a download never replaces a file. `now` stands in after
 * `MAX_NUMBERED` tries.
 */
export function freeFileName(
  name: string,
  taken: (name: string) => boolean,
  now: () => number = Date.now,
): string {
  if (!taken(name)) return name;
  const { stem, extension } = splitName(name);
  for (let number = 1; number <= MAX_NUMBERED; number += 1) {
    const candidate = `${stem} (${number})${extension}`;
    if (!taken(candidate)) return candidate;
  }
  return `${stem} (${now()})${extension}`;
}

/** Whether opening the file would run code, so Open only shows it. */
export function isRunnable(name: string): boolean {
  const dot = name.lastIndexOf('.');
  if (dot < 0) return false;
  return RUNNABLE.has(name.slice(dot + 1).toLowerCase());
}
