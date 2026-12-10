// Keeps every GitHub Action the workflows run pinned to a full commit SHA.
// Run by `pnpm check`.
//
// A tag like `@v4` can be moved to other code at any time, and that code then
// runs in our build jobs, including the one that publishes the installer. Each
// `uses:` names a 40-character commit with its version in a comment:
//
//   - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
//
// Find the commit for a version with
// `git ls-remote --tags https://github.com/<owner>/<repo> <tag>`; for an
// annotated tag take the `^{}` line. Local actions (`./…`) are exempt.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIRS = ['.github/workflows', '.github/actions'];
const USES = /^\s*-?\s*uses:\s*(\S+)(.*)$/;
const PINNED = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/;
const VERSION_COMMENT = /^\s+#\s*v?\d/;

/** @param {string} dir */
function yamlFiles(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true, recursive: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => e.isFile() && /\.ya?ml$/.test(e.name))
    .map((e) => join(e.parentPath, e.name));
}

const problems = [];
for (const file of DIRS.flatMap(yamlFiles)) {
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    const match = USES.exec(line);
    if (!match) return;
    const [, ref, rest] = match;
    if (ref.startsWith('./')) return;
    if (!PINNED.test(ref)) {
      problems.push(
        `${file}:${i + 1}: ${ref} is not pinned to a full commit SHA`,
      );
    } else if (!VERSION_COMMENT.test(rest)) {
      problems.push(
        `${file}:${i + 1}: ${ref} needs its version in a comment (# v1.2.3)`,
      );
    }
  });
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  console.error(
    '\nPin each action to a commit: see the comment at the top of scripts/pinned-actions.mjs.',
  );
  process.exit(1);
}
