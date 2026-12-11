/**
 * The changelog: what each build of the app changed, newest build first.
 * `changelog.json` holds it. The Windows build adds each new build's entry
 * as it builds (`.github/scripts/changelog.mjs`), so the app always ships
 * its own entry, and the guide shows the same list. Free of DOM and Node
 * code: the build script runs it too.
 */

/**
 * What kind of change a line is, in the order a build lists them: something
 * to try, something that works better, something that works again. Like
 * Keep a Changelog's Added, Changed and Fixed, in a user's words.
 */
export type ChangeKind = 'new' | 'improved' | 'fixed';

/** The kinds in the order lists show them, with their headings. */
export const CHANGE_KINDS: readonly { kind: ChangeKind; label: string }[] = [
  { kind: 'new', label: 'New' },
  { kind: 'improved', label: 'Improved' },
  { kind: 'fixed', label: 'Fixed' },
];

/** One change a user would notice, from the pull request that made it. */
export interface Change {
  pr: number;
  text: string;
  /** Missing in builds made before changes had kinds: `kindOf` guesses. */
  kind?: ChangeKind;
}

/** A `## What's new` line: its words, and its kind when it names one. */
export interface WhatsNewLine {
  text: string;
  kind: ChangeKind | undefined;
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
export function asLine(text: string): string {
  const line = plainLine(text).trim();
  const capped =
    line.length > MAX_LINE ? `${line.slice(0, MAX_LINE - 1)}…` : line;
  return /[.!?…]$/.test(capped) ? capped : `${capped}.`;
}

/**
 * The words a pull request may start a line with to name its kind, as in
 * `- Fixed: Tasks keep their order.` Keep a Changelog's own words count too.
 */
const KIND_WORDS: Record<string, ChangeKind> = {
  new: 'new',
  added: 'new',
  improved: 'improved',
  changed: 'improved',
  fixed: 'fixed',
  fix: 'fixed',
};

/** A line's kind prefix (`Fixed: `) split from its words, if it has one. */
export function splitKind(line: string): WhatsNewLine {
  const match = /^\(?([a-z]{3,8})\)?\s*[:\u2013\u2014-]\s+/i.exec(line);
  const kind = match ? KIND_WORDS[match[1]!.toLowerCase()] : undefined;
  return kind && match
    ? { kind, text: line.slice(match[0].length) }
    : { kind: undefined, text: line };
}

/**
 * A kind for a line that names none (a title, or a build from before kinds):
 * fixes say what works again or no longer goes wrong; anything else counts as
 * an improvement, since a new feature's line reads like one.
 */
export function guessKind(text: string): ChangeKind {
  if (
    /^(fix(es|ed)?|repair(s|ed)?)\b/i.test(text) ||
    /\b(no longer|any more|anymore|bug|crash(es|ed)?|broken|works? again|instead of (failing|crashing|freezing|hanging))\b/i.test(
      text,
    )
  ) {
    return 'fixed';
  }
  if (/^(new|add(s|ed)?)\b/i.test(text)) return 'new';
  return 'improved';
}

/** A change's kind: the one it was given, else a guess from its words. */
export function kindOf(change: Change): ChangeKind {
  return change.kind ?? guessKind(change.text);
}

/**
 * A build's changes grouped by kind, New first, keeping their order inside a
 * group; kinds without changes are left out.
 */
export function groupChanges<T extends Change>(
  changes: readonly T[],
): { kind: ChangeKind; label: string; changes: T[] }[] {
  return CHANGE_KINDS.map(({ kind, label }) => ({
    kind,
    label,
    changes: changes.filter((change) => kindOf(change) === kind),
  })).filter((group) => group.changes.length > 0);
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
    // A kind this build doesn't know (a newer build's) falls back to a guess.
    const changes = (e.changes as Change[]).map(
      ({ pr, text, kind }): Change => {
        const known = CHANGE_KINDS.find((k) => k.kind === kind)?.kind;
        return known ? { pr, text, kind: known } : { pr, text };
      },
    );
    return { ...(e as BuildEntry), changes };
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
 * user notices, each with the kind its prefix names. An empty array means
 * the section says it changes nothing a user sees (or lists nothing);
 * `undefined` means it has no such section.
 */
export function whatsNewLines(body: string): WhatsNewLine[] | undefined {
  const text = body.slice(0, MAX_BODY).replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const start = lines.findIndex((line) =>
    /^##\s+what['’]s new\s*$/i.test(line.trim()),
  );
  if (start < 0) return undefined;
  const out: WhatsNewLine[] = [];
  let fenced = false;
  let comment = false;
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
    // An HTML comment, even one over several lines, is a note to the writer.
    if (comment || line.startsWith('<!--')) {
      comment = !line.includes('-->');
      continue;
    }
    if (!line) continue;
    // "Nothing a user sees." as the first line: the section lists nothing.
    if (
      out.length === 0 &&
      /^(nothing|none)( a user (sees|notices))?\.?$/i.test(line)
    ) {
      return [];
    }
    const { kind, text } = splitKind(line);
    out.push({ kind, text: asLine(text) });
    if (out.length >= MAX_LINES) break;
  }
  return out;
}

/**
 * A new build's entry from the pull requests merged since the build before,
 * oldest first. A pull request's `## What's new` lines are its changes, with
 * the kinds they name; one without that section counts as its title, and one
 * that says "Nothing" is upkeep. A change without a kind gets a guessed one.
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
      const text = asLine(pull.title);
      changes.push({ pr: pull.number, text, kind: guessKind(text) });
    } else if (lines.length === 0) {
      upkeep += 1;
    } else {
      for (const { text, kind } of lines) {
        changes.push({ pr: pull.number, text, kind: kind ?? guessKind(text) });
      }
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

/** The builds of one day, as the By day list shows them. */
export interface DayEntry {
  /** `YYYY-MM-DD` (UTC), as the builds carry it. */
  date: string;
  /** Its builds, newest first. */
  builds: BuildEntry[];
  /** Every change of those builds, newest build first. */
  changes: Change[];
  upkeep: number;
}

/** `2026-12-10` (a build's day, in UTC) as `format` writes it. */
export function dayLabel(date: string, format: Intl.DateTimeFormat): string {
  return format.format(new Date(`${date}T00:00:00Z`));
}

/** Builds (newest first) gathered by the day they were built, newest first. */
export function daysOf(builds: readonly BuildEntry[]): DayEntry[] {
  const days: DayEntry[] = [];
  for (const entry of builds) {
    let day = days.at(-1);
    if (day?.date !== entry.date) {
      day = { date: entry.date, builds: [], changes: [], upkeep: 0 };
      days.push(day);
    }
    day.builds.push(entry);
    day.changes.push(...entry.changes);
    day.upkeep += entry.upkeep;
  }
  return days;
}

/** The line that stands for a build's or a day's internal changes, if any. */
export function upkeepLine(
  entry: Pick<BuildEntry, 'changes' | 'upkeep'>,
): string | undefined {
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

/**
 * The release notes' list of changes, as Markdown: each pull request's
 * changes (as `entryFor` reads them) under New, Improved and Fixed, then the
 * titles of those that changed nothing a user sees.
 */
export function notesByKind(pulls: readonly MergedPull[]): string[] {
  const lines: string[] = [];
  for (const group of groupChanges(
    entryFor({ build: 0, date: '', pulls, previousThrough: 0 }).changes,
  )) {
    lines.push(`### ${group.label}`, '');
    for (const change of group.changes) {
      lines.push(`- ${change.text} (#${change.pr})`);
    }
    lines.push('');
  }
  const upkeep = pulls.filter(
    (pull) => pull.body !== undefined && whatsNewLines(pull.body)?.length === 0,
  );
  if (upkeep.length > 0) {
    lines.push('### Behind the scenes', '');
    for (const pull of upkeep) lines.push(`- ${pull.title} (#${pull.number})`);
    lines.push('');
  }
  return lines;
}
