// Fails when a pull request's "## What's new" section is missing or lists a
// change without its kind. The description comes in PR_BODY.
// Usage: PR_BODY=... node whats-new-check.mjs
import {
  CHANGE_KINDS,
  whatsNewLines,
} from '../../apps/desktop/src/renderer/whats-new/changelog.ts';

const kinds = CHANGE_KINDS.map(({ label }) => `${label}:`).join(', ');
const lines = whatsNewLines(process.env.PR_BODY ?? '');
if (lines === undefined) {
  console.log(
    `::error::Add a "## What's new" section: one bullet per change a user would notice, starting with ${kinds} or "Nothing a user sees."`,
  );
  process.exit(1);
}
const unnamed = lines.filter((line) => line.kind === undefined);
for (const line of unnamed) {
  console.log(
    `::error::Start this What's new line with ${kinds} so the changelog can group it: ${line.text}`,
  );
}
if (unnamed.length > 0) process.exit(1);
console.log(
  lines.length === 0
    ? 'Nothing a user sees.'
    : lines.map((line) => `${line.kind}: ${line.text}`).join('\n'),
);
