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
// `git ls-remote --tags https://github.com/<owner>/<repo> '<tag>*'`; for an
// annotated tag take the `^{}` line, which is the commit (the other line is
// the tag object). Local actions (`./…`) are exempt; a Docker image is pinned
// by its digest (`docker://…@sha256:…`).

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIRS = ['.github/workflows', '.github/actions'];
// `uses:` as a key of a step, also inside a flow mapping (`- { uses: … }`).
const USES = /(?:^|[{,])\s*-?\s*uses:\s*(['"]?)([^\s'",}]+)\1(.*)$/;
const PINNED = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/;
const DOCKER_PINNED = /^docker:\/\/\S+@sha256:[0-9a-f]{64}$/;
const VERSION_COMMENT = /#\s*v?\d/;

/** @param {string} dir */
function yamlFiles(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true, recursive: true });
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT')
      return [];
    throw error;
  }
  return entries
    .filter((e) => e.isFile() && /\.ya?ml$/.test(e.name))
    .map((e) => join(e.parentPath, e.name));
}

/**
 * @param {string} ref
 * @param {string} rest what follows the ref on its line
 * @returns {string | undefined} what is wrong, if anything
 */
function problemWith(ref, rest) {
  if (ref.startsWith('./')) return undefined;
  if (ref.startsWith('docker://')) {
    return DOCKER_PINNED.test(ref)
      ? undefined
      : `${ref} is not pinned to an image digest (@sha256:…)`;
  }
  if (!PINNED.test(ref)) return `${ref} is not pinned to a full commit SHA`;
  if (!VERSION_COMMENT.test(rest)) {
    return `${ref} needs its version in a comment (# v1.2.3)`;
  }
  return undefined;
}

const files = DIRS.flatMap(yamlFiles);
if (files.length === 0) {
  console.error(`No workflow files found under ${DIRS.join(' or ')}.`);
  process.exit(1);
}

const problems = [];
for (const file of files) {
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    const match = USES.exec(line);
    if (!match) return;
    const [, , ref = '', rest = ''] = match;
    const problem = problemWith(ref, rest);
    if (problem) problems.push(`${file}:${i + 1}: ${problem}`);
  });
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  console.error(
    '\nPin each action to a commit: see the comment at the top of scripts/pinned-actions.mjs.',
  );
  process.exit(1);
}
