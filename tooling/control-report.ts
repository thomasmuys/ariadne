import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { changedPaths, isControlPath } from './control-changes.ts';

/** Detection is evidence, never authorization to merge a control change. */
export function controlReport(
  baseSha: string,
  headSha: string,
  paths: string[],
  classify: (path: string) => boolean,
): string {
  if (![baseSha, headSha].every((sha) => /^[a-f0-9]{40}$/.test(sha))) {
    throw new Error('Expected full base and head commit SHAs');
  }
  const protectedPaths = paths.filter(classify).sort();
  return JSON.stringify(
    {
      schemaVersion: 1,
      baseSha,
      headSha,
      protectedPaths,
      disposition: protectedPaths.length
        ? 'independent-control-review-required'
        : 'ordinary-review-required',
      mergeAuthorized: false,
    },
    null,
    2,
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const base = process.env['BASE_SHA'] ?? '';
  const head = process.env['HEAD_SHA'] ?? '';
  console.log(
    controlReport(base, head, changedPaths(base, head), isControlPath),
  );
}
