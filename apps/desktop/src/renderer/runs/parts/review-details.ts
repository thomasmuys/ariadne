import type { RunReviewDetails } from '@ariadne/contracts';
import { splitDiff, type DiffPart } from '../state/diff.ts';
import { el } from '../../dom.ts';

/** Most lines of one file's diff drawn; the rest is summed up. */
const MAX_DIFF_LINES = 3_000;
/** Up to this many changed files show their diffs open. */
const MAX_OPEN_FILES = 20;

/** A finished queued run's work for review: summary, tests and diff. */
export function reviewDetails(details: RunReviewDetails): Node[] {
  const parts: Node[] = [];
  if (details.summary)
    parts.push(
      el('h3', { textContent: 'Summary' }),
      el('p', { className: 'run-summary', textContent: details.summary }),
    );
  if (details.tests) parts.push(...tests(details.tests));
  const added = details.files.reduce((n, f) => n + (f.added ?? 0), 0);
  const removed = details.files.reduce((n, f) => n + (f.removed ?? 0), 0);
  parts.push(
    el('h3', {
      textContent:
        details.files.length === 0
          ? 'No changed files'
          : `Changed files (${details.files.length}): +${added} −${removed}`,
    }),
  );
  const stats = new Map(details.files.map((file) => [file.path, file]));
  const open = details.files.length <= MAX_OPEN_FILES;
  for (const part of splitDiff(details.diff)) {
    const stat = stats.get(part.path);
    const counts =
      stat && stat.added !== null
        ? ` +${stat.added} −${stat.removed ?? 0}`
        : '';
    parts.push(fileDiff(part, counts, open));
  }
  if (details.truncated)
    parts.push(
      el('p', {
        className: 'hint',
        textContent:
          'The diff is too long to show in full. Open the branch to see the rest.',
      }),
    );
  return parts;
}

function tests(run: NonNullable<RunReviewDetails['tests']>): Node[] {
  return [
    el('h3', { textContent: run.isError ? 'Tests failed' : 'Tests' }),
    el(
      'details',
      { className: 'run-tool', open: run.isError },
      el(
        'summary',
        {},
        el('span', { className: 'run-tool-name', textContent: 'Bash' }),
        ` ${run.command}`,
      ),
      el('pre', {
        className: run.isError ? 'run-output run-output-error' : 'run-output',
        textContent: run.output || '(no output)',
      }),
    ),
  ];
}

function fileDiff(part: DiffPart, counts: string, open: boolean): Node {
  const lines = part.lines.slice(0, MAX_DIFF_LINES);
  const code = el(
    'pre',
    { className: 'run-diff' },
    ...lines.map((line) =>
      el('span', {
        className: `diff-${line.kind}`,
        textContent: line.text || ' ',
      }),
    ),
  );
  if (part.lines.length > lines.length)
    code.append(
      el('span', {
        className: 'diff-meta',
        textContent: `… ${part.lines.length - lines.length} more lines`,
      }),
    );
  return el(
    'details',
    { className: 'run-diff-file', open },
    el(
      'summary',
      {},
      el('code', { textContent: part.path }),
      el('span', { className: 'run-file-change', textContent: counts }),
    ),
    code,
  );
}
