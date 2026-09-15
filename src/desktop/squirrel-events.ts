import { execFile } from 'node:child_process';
import { basename, dirname, resolve } from 'node:path';

export function squirrelAction(
  platform: string,
  args: readonly string[],
): 'create' | 'remove' | 'quit' | null {
  if (platform !== 'win32') return null;
  switch (args[1]) {
    case '--squirrel-install':
    case '--squirrel-updated':
      return 'create';
    case '--squirrel-uninstall':
      return 'remove';
    case '--squirrel-obsolete':
      return 'quit';
    default:
      return null;
  }
}

/** Installer callbacks finish before any window or database probe starts. */
export function handleSquirrelEvent(
  action: 'create' | 'remove' | 'quit',
  executable: string,
  exit: (code: number) => void,
): void {
  if (action === 'quit') {
    exit(0);
    return;
  }
  execFile(
    resolve(dirname(executable), '..', 'Update.exe'),
    [
      action === 'create' ? '--createShortcut' : '--removeShortcut',
      basename(executable),
    ],
    { windowsHide: true, timeout: 15_000 },
    (error) => {
      if (error) console.error('Installer shortcut operation failed', error);
      exit(error ? 1 : 0);
    },
  );
}
