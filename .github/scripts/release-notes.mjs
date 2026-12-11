// Writes release notes for a desktop build: the changes since the previous
// build grouped under New, Improved and Fixed (from each pull request's
// "What's new" lines, like the app's changelog), then each pull request's
// "Try it" steps.
// Usage: node release-notes.mjs <owner/repo> <sha> <build-number>  (needs gh)
import { execFileSync } from 'node:child_process';
import {
  CHANGE_KINDS,
  guessKind,
  plainLine,
  whatsNewLines,
} from '../../apps/desktop/src/renderer/whats-new/changelog.ts';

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
const pulls = prNumbers.reverse().map((n) => api(`pulls/${n}`));
const changes = pulls.flatMap((pr) => {
  const found = whatsNewLines(pr.body ?? '') ?? [
    { text: plainLine(pr.title), kind: undefined },
  ];
  return found.map(({ text, kind }) => ({
    text,
    kind: kind ?? guessKind(text),
    number: pr.number,
  }));
});
for (const { kind, label } of CHANGE_KINDS) {
  const ofKind = changes.filter((change) => change.kind === kind);
  if (ofKind.length === 0) continue;
  lines.push(`### ${label}`, '');
  for (const change of ofKind)
    lines.push(`- ${change.text} (#${change.number})`);
  lines.push('');
}
const upkeep = pulls.filter((pr) => whatsNewLines(pr.body ?? '')?.length === 0);
if (upkeep.length > 0) {
  lines.push('### Behind the scenes', '');
  for (const pr of upkeep) lines.push(`- ${pr.title} (#${pr.number})`);
  lines.push('');
}
const withSteps = pulls.flatMap((pr) => {
  const steps = tryIt(pr.body);
  return steps ? [{ pr, steps }] : [];
});
if (withSteps.length > 0) {
  lines.push('## Try it', '');
  for (const { pr, steps } of withSteps) {
    lines.push(`**${pr.title}** (#${pr.number})`, '', steps, '');
  }
}
process.stdout.write(`${lines.join('\n')}\n`);
