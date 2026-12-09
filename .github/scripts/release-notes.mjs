// Writes release notes for a desktop build: the pull requests merged since the
// previous build, each with its "Try it" section when the PR has one.
// Usage: node release-notes.mjs <owner/repo> <sha> <build-number>  (needs gh)
import { execFileSync } from 'node:child_process';

const [repo, sha, build] = process.argv.slice(2);
const gh = (...args) =>
  execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64e6 });
const api = (path) => JSON.parse(gh('api', `repos/${repo}/${path}`));

const releases = api('releases?per_page=30').filter(
  (r) => r.tag_name.startsWith('build-') && r.tag_name !== `build-${build}`,
);
const previous = releases[0]?.tag_name;

// The first build lists everything since the v2 fresh start.
const since = previous ?? 'v0-archive';
const commits = api(`compare/${since}...${sha}`).commits;

const prNumbers = [
  ...new Set(
    commits
      .map((c) => c.commit.message.split('\n')[0].match(/\(#(\d+)\)\s*$/)?.[1])
      .filter(Boolean)
      .map(Number),
  ),
];

/** The body of a "## Try it" section, if the PR has one. */
function tryIt(body) {
  const sections = (body ?? '').split(/^## +/m);
  const heading = /^try it\b[^\n]*\n/i;
  const section = sections.find((s) => heading.test(s));
  return section?.replace(heading, '').trim() || undefined;
}

const lines = [
  `Build ${build} from \`${sha.slice(0, 7)}\`. Install with the \`.exe\` below.`,
  '',
  'The installer is not signed yet: if Windows SmartScreen warns you, choose **More info → Run anyway**.',
  '',
  `## Changes since ${previous ?? 'the v2 fresh start'}`,
  '',
];
if (prNumbers.length === 0)
  lines.push('- No pull requests merged since the last build.');
for (const n of prNumbers.reverse()) {
  const pr = api(`pulls/${n}`);
  lines.push(`- **${pr.title}** (#${n})`);
  const steps = tryIt(pr.body);
  if (steps) {
    lines.push('', ...steps.split('\n').map((l) => (l ? `  ${l}` : '')), '');
  }
}
process.stdout.write(`${lines.join('\n')}\n`);
