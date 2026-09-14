import { execFileSync } from 'node:child_process';

export function isControlPath(path: string): boolean {
  return (
    // Historical location, but executable policy for mandatory npm run check:plan.
    // Its Markdown/JSON inputs remain validation data, not executable controls.
    path === 'docs/ideation/2026-09-14/validate-plan.cjs' ||
    /(^|\/)AGENTS\.md$/.test(path) ||
    // The desktop entrypoints use nested TypeScript project configurations.
    /(^|\/)tsconfig[^/]*\.json$/.test(path) ||
    /^(\.github\/|tooling\/|verification\/|tests\/|docs\/(automation|quality)\/|package(?:-lock)?\.json$|tsconfig.*\.json$|.*\.config\.[cm]?[jt]s$|\.prettier|\.node-version$|\.npmrc$|\.gitignore$|\.gitattributes$)/.test(
      path,
    )
  );
}

export function assertNoControlChanges(paths: string[]): void {
  const controls = paths.filter(isControlPath);
  if (controls.length > 0) {
    throw new Error(
      `Control-system changes require independent review under accepted policy; routine CI cannot authorize them:\n${controls.join('\n')}`,
    );
  }
}

export function changedPaths(base: string, head: string): string[] {
  for (const sha of [base, head]) {
    if (!/^[a-f0-9]{40}$/.test(sha))
      throw new Error('Expected a full commit SHA');
  }
  return execFileSync(
    'git',
    ['diff', '--no-renames', '--name-only', '-z', base, head],
    { encoding: 'utf8' },
  )
    .split('\0')
    .filter(Boolean);
}
