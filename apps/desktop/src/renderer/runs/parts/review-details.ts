import { splitDiff, type RunReviewDetails } from '@ariadne/contracts';
import { el } from '../../dom.ts';
import { drawDiffFile, type DiffFile } from './diff-file.ts';
/** Up to this many changed files show their diffs open. */
const MAX_OPEN_FILES = 20;

/** A finished queued run's work as drawn, with each file of its diff. */
export interface DrawnReview {
  nodes: Node[];
  files: DiffFile[];
}

/** A finished queued run's work for review: summary, tests and diff. */
export function reviewDetails(details: RunReviewDetails): DrawnReview {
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
  const files = splitDiff(details.diff).map((part) => {
    const stat = stats.get(part.path);
    const counts =
      stat && stat.added !== null
        ? ` +${stat.added} −${stat.removed ?? 0}`
        : '';
    return drawDiffFile(part, counts, open);
  });
  parts.push(...files.map((file) => file.element));
  if (details.truncated)
    parts.push(
      el('p', {
        className: 'hint',
        textContent:
          'The diff is too long to show in full. Open the branch to see the rest.',
      }),
    );
  return { nodes: parts, files };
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
