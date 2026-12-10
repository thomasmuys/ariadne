// The app's changelog for the What's new page: the same file Settings >
// What's new shows. The Guide workflow brings it up to date with the newest
// published build before it builds (.github/scripts/changelog.mjs).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  parseChangelog,
  plainLine,
  upkeepLine,
} from '../../apps/desktop/src/renderer/whats-new/changelog.ts';

const FILE = join(
  import.meta.dirname,
  '../../apps/desktop/src/renderer/whats-new/changelog.json',
);

const DAY = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

export default {
  watch: [FILE],
  load() {
    const { builds } = parseChangelog(JSON.parse(readFileSync(FILE, 'utf8')));
    return builds.map((entry) => ({
      build: entry.build,
      day: DAY.format(new Date(`${entry.date}T00:00:00Z`)),
      changes: entry.changes.map((change) => ({
        ...change,
        text: plainLine(change.text),
      })),
      upkeep: upkeepLine(entry) ?? null,
    }));
  },
};
