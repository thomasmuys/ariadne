// Brings the app's changelog (apps/desktop/src/renderer/whats-new/changelog.json)
// up to date before a build or the guide uses it:
//   1. adds the builds the newest published release knows and this file
//      doesn't (each release carries its changelog.json), and
//   2. with --build N --sha SHA, adds build N: the pull requests merged on
//      main since the newest build, each with its "## What's new" lines or
//      else its title.
// The file in the repository is the base, so a line corrected there wins.
// Usage: node changelog.mjs <owner/repo> [--build N --sha SHA]   (needs gh and git)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  entryFor,
  mergeChangelogs,
  parseChangelog,
  pullsAfter,
} from '../../apps/desktop/src/renderer/whats-new/changelog.ts';

const FILE = 'apps/desktop/src/renderer/whats-new/changelog.json';
const [repo, ...rest] = process.argv.slice(2);
const flag = (name) => {
  const at = rest.indexOf(name);
  return at < 0 ? undefined : rest[at + 1];
};
const build =
  flag('--build') === undefined ? undefined : Number(flag('--build'));
const sha = flag('--sha');
if (!repo || (build !== undefined && (!Number.isInteger(build) || !sha))) {
  console.error('Usage: node changelog.mjs <owner/repo> [--build N --sha SHA]');
  process.exit(2);
}

const run = (cmd, args) =>
  execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64e6 });

/** Tries `work` a few times: one failed call must not lose a build its notes. */
function retry(work) {
  for (let attempt = 1; ; attempt++) {
    try {
      return work();
    } catch (error) {
      if (attempt >= 3) throw error;
    }
  }
}

let changelog = parseChangelog(JSON.parse(readFileSync(FILE, 'utf8')));

// 1. What the newest published build knows.
try {
  const releases = JSON.parse(
    retry(() => run('gh', ['api', `repos/${repo}/releases?per_page=30`])),
  );
  const latest = releases.find(
    (release) =>
      release.tag_name.startsWith('build-') &&
      release.assets.some((asset) => asset.name === 'changelog.json'),
  );
  if (latest) {
    const dir = mkdtempSync(join(tmpdir(), 'changelog-'));
    try {
      retry(() =>
        run('gh', [
          'release',
          'download',
          latest.tag_name,
          '--repo',
          repo,
          '--pattern',
          'changelog.json',
          '--dir',
          dir,
        ]),
      );
      const published = parseChangelog(
        JSON.parse(readFileSync(join(dir, 'changelog.json'), 'utf8')),
      );
      changelog = mergeChangelogs(changelog, published);
      console.log(
        `Took builds up to ${published.builds[0]?.build} from ${latest.tag_name}.`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
} catch (error) {
  // The checked-in history still ships; the next build fills the gap.
  console.warn('Could not read the published changelog:', error.message);
}

// 2. This build.
const newest = changelog.builds[0];
if (build !== undefined && (!newest || build > newest.build)) {
  const subjects = run('git', [
    'log',
    '--first-parent',
    '--reverse',
    '--format=%s',
    sha,
  ])
    .split('\n')
    .filter(Boolean);
  const merged = pullsAfter(subjects, newest?.through ?? 0);
  const pulls = merged.map(({ number, title }) => {
    try {
      const pull = JSON.parse(
        retry(() => run('gh', ['api', `repos/${repo}/pulls/${number}`])),
      );
      return { number, title: pull.title || title, body: pull.body ?? '' };
    } catch (error) {
      console.warn(
        `Could not read #${number}, using its title:`,
        error.message,
      );
      return { number, title, body: undefined };
    }
  });
  const entry = entryFor({
    build,
    date: new Date().toISOString().slice(0, 10),
    pulls,
    previousThrough: newest?.through ?? 0,
  });
  changelog = { builds: [entry, ...changelog.builds] };
  console.log(
    `Build ${build}: ${entry.changes.length} changes and ${entry.upkeep} internal from ${pulls.length} pull requests.`,
  );
}

writeFileSync(FILE, `${JSON.stringify(changelog, null, 2)}\n`);
