// The app's changelog for the What's new page: the same file Settings >
// What's new shows. The Guide workflow brings it up to date with the newest
// published build before it builds (.github/scripts/changelog.mjs).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  daysOf,
  groupChanges,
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

const WEEKDAY = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

const at = (date) => new Date(`${date}T00:00:00Z`);

/** Changes under New, Improved and Fixed, in plain text. */
const groups = (changes) =>
  groupChanges(changes).map(({ kind, label, changes: ofKind }) => ({
    kind,
    label,
    changes: ofKind.map((change) => ({
      pr: change.pr,
      text: plainLine(change.text),
    })),
  }));

export default {
  watch: [FILE],
  load() {
    const { builds } = parseChangelog(JSON.parse(readFileSync(FILE, 'utf8')));
    return {
      builds: builds.map((entry) => ({
        build: entry.build,
        day: DAY.format(at(entry.date)),
        groups: groups(entry.changes),
        upkeep: upkeepLine(entry) ?? null,
      })),
      days: daysOf(builds).map((day) => {
        const newest = day.builds[0].build;
        const oldest = day.builds.at(-1).build;
        return {
          date: day.date,
          day: WEEKDAY.format(at(day.date)),
          span:
            newest === oldest
              ? `Build ${newest}`
              : `Builds ${oldest} to ${newest}`,
          groups: groups(day.changes),
          upkeep: upkeepLine(day) ?? null,
        };
      }),
    };
  },
};
