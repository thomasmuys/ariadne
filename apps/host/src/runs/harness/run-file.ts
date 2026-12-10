import type { RunFile } from '@ariadne/contracts';
import { isAbsolute, relative, resolve } from 'node:path';
import type { NewFile } from '../records/records.ts';

/**
 * A file an agent changed, relative to the run's folder if inside it.
 * Undefined when `path` is no usable path.
 */
export function runFile(
  folder: string,
  path: unknown,
  change: RunFile['change'],
): NewFile | undefined {
  if (typeof path !== 'string' || !path || path.includes('\0'))
    return undefined;
  const absolute = resolve(folder, path);
  const inside = relative(folder, absolute);
  return {
    path:
      inside && !inside.startsWith('..') && !isAbsolute(inside)
        ? inside
        : absolute,
    change,
  };
}
