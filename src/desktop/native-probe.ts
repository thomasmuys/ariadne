import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { runNativeProbe } from '../service/index.ts';
import type { NativeProbePhase } from '../service/index.ts';

export interface NativeProbeCommand {
  readonly phase: NativeProbePhase;
  readonly directory: string;
}

/** Local executable arguments only; this command has no IPC or preload route. */
export function parseNativeProbeCommand(
  args: readonly string[],
): NativeProbeCommand | null {
  const marker = args.findIndex((arg) =>
    arg.startsWith('--ariadne-native-probe'),
  );
  if (marker === -1) return null;
  const [flag, phase, directory, ...extra] = args.slice(marker);
  if (
    flag !== '--ariadne-native-probe' ||
    !['create', 'reopen', 'fail', 'recover'].includes(phase ?? '') ||
    !directory ||
    !isAbsolute(directory) ||
    extra.length > 0
  ) {
    throw new Error(
      'Expected --ariadne-native-probe <create|reopen|fail|recover> <absolute disposable directory>',
    );
  }
  return { phase: phase as NativeProbePhase, directory: resolve(directory) };
}

export function executeNativeProbeCommand(
  command: NativeProbeCommand,
  runtime: { readonly packaged: boolean; readonly appPath: string },
  migrationsDirectory: string,
): void {
  const result = runNativeProbe({ ...command, migrationsDirectory });
  const nativePaths = Object.keys(require.cache).filter((path) =>
    path.endsWith('.node'),
  );
  if (nativePaths.length !== 1)
    throw new Error('Expected exactly one loaded native database artifact');
  const nativePath = nativePaths[0];
  if (!nativePath) throw new Error('Native database artifact was not loaded');
  const evidence = {
    ...result,
    ...runtime,
    executable: process.execPath,
    cwd: process.cwd(),
    platform: process.platform,
    architecture: process.arch,
    versions: process.versions,
    nativePath,
    nativeSha256: createHash('sha256')
      .update(readFileSync(nativePath))
      .digest('hex'),
  };
  writeFileSync(
    resolve(command.directory, `${command.phase}.json`),
    JSON.stringify(evidence, null, 2) + '\n',
    { flag: 'wx' },
  );
}
