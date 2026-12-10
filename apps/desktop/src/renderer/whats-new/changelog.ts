/**
 * The changelog: what each build of the app changed, newest build first.
 * `changelog.json` holds it. The Windows build adds each new build's entry
 * as it builds (`.github/scripts/changelog.mjs`), so the app always ships
 * its own entry, and the guide shows the same list. Free of DOM and Node
 * code: the build script runs it too.
 */

/** One change a user would notice, from the pull request that made it. */
export interface Change {
  pr: number;
  text: string;
}

/** One build: what it shipped since the build before it. */
export interface BuildEntry {
  build: number;
  /** The day it was built, as `YYYY-MM-DD` (UTC). */
  date: string;
  /** The last pull request merged into it, where the next build starts. */
  through: number;
  changes: Change[];
  /** How many internal changes (CI, refactors, docs) it also shipped. */
  upkeep: number;
}

export interface Changelog {
  builds: BuildEntry[];
}

/** A merged pull request, as the build script reads it. */
export interface MergedPull {
  number: number;
  title: string;
  /** Its description; missing when it could not be read. */
  body?: string | undefined;
}

/** Caps for text from pull requests, which anyone with access can write. */
const MAX_BODY = 64_000;
const MAX_LINE = 200;
const MAX_LINES = 10;

/**
 * A change's words without Markdown marks (`**History**`, `` `/file` ``):
 * the lists show plain text, and pull requests write in Markdown.
 */
export function plainLine(text: string): string {
  return text.replace(/\*\*|__|`/g, '');
}

/** A change's line as the list shows it: capped, ending in a full stop. */
function asLine(text: string): string {
  const line = plainLine(text).trim();
  const capped =
    line.length > MAX_LINE ? `${line.slice(0, MAX_LINE - 1)}…` : line;
  return /[.!?…]$/.test(capped) ? capped : `${capped}.`;
}

/** The build number in a version like `0.1.260`, if it is a release. */
export function buildOf(version: string): number | undefined {
  const match = /^0\.1\.(\d+)$/.exec(version);
  return match ? Number(match[1]) : undefined;
}

/**
 * The changelog read from JSON, or an error naming what is wrong. Entries
 * come out newest build first.
 */
export function parseChangelog(data: unknown): Changelog {
  const builds = (data as { builds?: unknown } | null)?.builds;
  if (!Array.isArray(builds)) throw new Error('The changelog has no builds.');
  const out = builds.map((entry: unknown, index): BuildEntry => {
    const e = entry as Partial<BuildEntry> | null;
    const ok =
      e &&
      Number.isInteger(e.build) &&
      Number.isInteger(e.through) &&
      Number.isInteger(e.upkeep) &&
      typeof e.date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(e.date) &&
      Array.isArray(e.changes) &&
      e.changes.every(
        (c: Partial<Change> | null) =>
          c && Number.isInteger(c.pr) && typeof c.text === 'string',
      );
    if (!ok) throw new Error(`Changelog entry ${index} is not valid.`);
    return e as BuildEntry;
  });
  return { builds: out.sort((a, b) => b.build - a.build) };
}

/**
 * `base`, plus the builds in `newer` that come after its newest one. The
 * checked-in file is the base, so a line corrected there wins over the copy
 * an older release carries.
 */
export function mergeChangelogs(base: Changelog, newer: Changelog): Changelog {
  const newest = base.builds[0]?.build ?? 0;
  const added = newer.builds.filter((entry) => entry.build > newest);
  return { builds: [...added, ...base.builds] };
}

/**
 * The lines of a pull request's `## What's new` section, one per change a
 * user notices. An empty array means the section says it changes nothing
 * a user sees (or lists nothing); `undefined` means it has no such section.
 */
export function whatsNewLines(body: string): string[] | undefined {
  const text = body.slice(0, MAX_BODY).replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const start = lines.findIndex((line) =>
    /^##\s+what['’]s new\s*$/i.test(line.trim()),
  );
  if (start < 0) return undefined;
  const out: string[] = [];
  let fenced = false;
  for (const raw of lines.slice(start + 1)) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    if (/^#{1,6}\s/.test(trimmed)) break;
    const line = trimmed
      .replace(/^(?:[-*+]|\d{1,3}[.)])\s+/, '')
      .replace(/^\[[ xX]\]\s+/, '')
      .trim();
    if (!line || line.startsWith('<!--')) continue;
    // "Nothing a user sees." as the first line: the section lists nothing.
    if (
      out.length === 0 &&
      /^(nothing|none)( a user (sees|notices))?\.?$/i.test(line)
    ) {
      return [];
    }
    out.push(asLine(line));
    if (out.length >= MAX_LINES) break;
  }
  return out;
}

/**
 * A new build's entry from the pull requests merged since the build before,
 * oldest first. A pull request's `## What's new` lines are its changes; one
 * without that section counts as its title, and one that says "Nothing" is
 * upkeep.
 */
export function entryFor(options: {
  build: number;
  date: string;
  pulls: readonly MergedPull[];
  /** Where the build before stopped, when no pull request came since. */
  previousThrough: number;
}): BuildEntry {
  const { build, date, pulls, previousThrough } = options;
  const changes: Change[] = [];
  let upkeep = 0;
  for (const pull of pulls) {
    const lines =
      pull.body === undefined ? undefined : whatsNewLines(pull.body);
    if (lines === undefined) {
      changes.push({ pr: pull.number, text: asLine(pull.title) });
    } else if (lines.length === 0) {
      upkeep += 1;
    } else {
      for (const text of lines) changes.push({ pr: pull.number, text });
    }
  }
  return {
    build,
    date,
    through: pulls.at(-1)?.number ?? previousThrough,
    changes,
    upkeep,
  };
}

/** The pull request number at the end of a squash-merge subject, `(#606)`. */
export function pullOfSubject(subject: string): number | undefined {
  const match = /\(#(\d+)\)\s*$/.exec(subject);
  return match ? Number(match[1]) : undefined;
}

/**
 * The pull requests on `main` after `through`, from first-parent commit
 * subjects oldest first. Commits without a pull request number are skipped.
 * All of them when `through` is 0 (no build yet); an error when `through` is
 * not on `main`, which would otherwise list the whole history again.
 */
export function pullsAfter(
  subjects: readonly string[],
  through: number,
): { number: number; title: string }[] {
  const pulls = subjects.flatMap((subject) => {
    const number = pullOfSubject(subject);
    return number === undefined
      ? []
      : [{ number, title: subject.replace(/\s*\(#\d+\)\s*$/, '') }];
  });
  if (through === 0) return pulls;
  const at = pulls.findIndex((pull) => pull.number === through);
  if (at < 0) {
    throw new Error(`Pull request #${through} is not on main's history.`);
  }
  return pulls.slice(at + 1);
}

/** The builds after `seen` up to `current`, newest first. */
export function buildsSince(
  changelog: Changelog,
  seen: number,
  current: number,
): BuildEntry[] {
  return changelog.builds.filter(
    (entry) => entry.build > seen && entry.build <= current,
  );
}

/** The line that stands for a build's internal changes, if it has any. */
export function upkeepLine(entry: BuildEntry): string | undefined {
  if (entry.upkeep === 0) {
    return entry.changes.length === 0 ? 'No changes listed.' : undefined;
  }
  const what =
    entry.upkeep === 1
      ? 'One behind-the-scenes improvement'
      : `${entry.upkeep} behind-the-scenes improvements`;
  return entry.changes.length === 0
    ? `${what}.`
    : `Plus ${what.toLowerCase()}.`;
}
