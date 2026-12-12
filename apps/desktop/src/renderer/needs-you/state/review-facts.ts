import type { RunReviewDetails } from '@ariadne/contracts';
import { plural } from '../../plural.ts';

/** Changed files Needs you names before "and N more". */
const NAMED_FILES = 6;

/** What a review item says about the work, in short. */
export interface ReviewFacts {
  /** `12 files changed, +340 −28`, or `No files changed`. */
  changes: string;
  /** The first files changed, with their counts. */
  files: string[];
  /** `and 6 more files`, when there are more. */
  more: string | undefined;
  /** How its last check went: `Checks passed: pnpm test`. */
  checks: string;
  /** Whether that check failed. */
  checksFailed: boolean;
}

/** The facts a review item shows, from what `runs.review` sent. */
export function reviewFacts(details: RunReviewDetails): ReviewFacts {
  const { files, tests } = details;
  const added = files.reduce((sum, file) => sum + (file.added ?? 0), 0);
  const removed = files.reduce((sum, file) => sum + (file.removed ?? 0), 0);
  const rest = files.length - NAMED_FILES;
  return {
    changes:
      files.length === 0
        ? 'No files changed'
        : `${plural(files.length, 'file')} changed, +${added} −${removed}`,
    files: files
      .slice(0, NAMED_FILES)
      .map((file) =>
        file.added === null
          ? `${file.path} (binary)`
          : `${file.path} +${file.added} −${file.removed ?? 0}`,
      ),
    more: rest > 0 ? `and ${plural(rest, 'more file')}` : undefined,
    checks: tests
      ? `${tests.isError ? 'Checks failed' : 'Checks passed'}: ${tests.command}`
      : 'No checks ran in this run.',
    checksFailed: tests?.isError ?? false,
  };
}
