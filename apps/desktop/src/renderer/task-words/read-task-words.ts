import { localDay, type TaskPriority } from '@ariadne/contracts';
import {
  calendarDay,
  dayAfter,
  dayOfMonth,
  isoDay,
  LED_WEEKDAYS,
  MONTHS,
  WEEKDAYS,
  yearOf,
} from './day-words.ts';

/** What task words can set. */
export const TASK_WORD_KINDS = ['due', 'time', 'project', 'priority'] as const;
export type TaskWordKind = (typeof TASK_WORD_KINDS)[number];

/**
 * Longest text read for task words. Titles stop at 500 characters, so
 * anything longer is saved as typed (and refused as too long) unread.
 */
export const MAX_TASK_WORDS_TEXT = 1_000;

/** A project task words can name with `#`. */
export interface TaskWordsProject {
  id: string;
  name: string;
}

/** The fields task words set on a new task. */
export interface TaskWordFields {
  dueDate?: string;
  remindAt?: string;
  projectId?: string;
  priority?: Exclude<TaskPriority, 'none'>;
}

/** One thing read from the text: what it sets, and the words that said it. */
export type TaskWord =
  | { kind: 'due'; words: string; dueDate: string }
  | { kind: 'time'; words: string; remindAt: Date }
  | { kind: 'project'; words: string; project: TaskWordsProject }
  | {
      kind: 'priority';
      words: string;
      priority: Exclude<TaskPriority, 'none'>;
    };

export interface TaskWords {
  /** The text without the words that were read. */
  title: string;
  /** In the order their words come in the text. */
  read: TaskWord[];
  fields: TaskWordFields;
}

export interface ReadTaskWordsOptions {
  /** Projects `#Name` can pick, in any order. */
  projects: readonly TaskWordsProject[];
  now: Date;
  /** Kinds the user took off: their words stay in the title. */
  skip?: ReadonlySet<TaskWordKind>;
}

/** A word of the text and its lower-case form without a trailing `,` or `.`. */
interface Word {
  text: string;
  key: string;
}

/** What a reader saw at a word, before the reminder's day is known. */
type Seen =
  | { kind: 'due'; dueDate: string }
  | { kind: 'time'; hours: number; minutes: number }
  | { kind: 'project'; project: TaskWordsProject }
  | { kind: 'priority'; priority: Exclude<TaskPriority, 'none'> };

/** What a reader found at a word: how many words it used, and what it saw. */
interface Found {
  count: number;
  seen: Seen;
}

const PRIORITY_WORDS: Record<string, Exclude<TaskPriority, 'none'>> = {
  low: 'low',
  medium: 'medium',
  med: 'medium',
  high: 'high',
  urgent: 'urgent',
};

/** Words before a date or a time that go with it: "on Friday", "at 14:00". */
const DATE_LEAD = new Set(['on', 'by', 'due']);
const TIME_LEAD = new Set(['at']);

/** Splits on runs of whitespace in one pass; never a regex over the text. */
function wordsOf(text: string): Word[] {
  const words: Word[] = [];
  let start = -1;
  for (let i = 0; i <= text.length; i += 1) {
    const space = i === text.length || /\s/.test(text.charAt(i));
    if (space && start >= 0) {
      const word = text.slice(start, i);
      words.push({ text: word, key: word.toLowerCase().replace(/[,.]$/, '') });
      start = -1;
    } else if (!space && start < 0) start = i;
  }
  return words;
}

function due(day: Date | undefined, count: number): Found | undefined {
  return day && { count, seen: { kind: 'due', dueDate: localDay(day) } };
}

/** today, tomorrow, a weekday (the next one after today). */
function namedDay(key: string, today: Date, led: boolean): Date | undefined {
  if (key === 'today' || key === 'tonight') return today;
  if (key === 'tomorrow' || key === 'tmrw' || key === 'tmr') {
    return dayAfter(today, 1);
  }
  const weekday = WEEKDAYS[key] ?? (led ? LED_WEEKDAYS[key] : undefined);
  if (weekday === undefined) return undefined;
  return dayAfter(today, (weekday - today.getDay() + 7) % 7 || 7);
}

/** next week (its Monday), next month (its 1st), next Friday (next week's). */
function nextDay(next: string, today: Date): Date | undefined {
  if (next === 'month') {
    return new Date(today.getFullYear(), today.getMonth() + 1, 1, 12);
  }
  const monday = dayAfter(today, (1 - today.getDay() + 7) % 7 || 7);
  if (next === 'week') return monday;
  const weekday = WEEKDAYS[next] ?? LED_WEEKDAYS[next];
  return weekday === undefined
    ? undefined
    : dayAfter(monday, (weekday + 6) % 7);
}

/** in 3 days, in 2 weeks. */
function inDays(amount: string, unit: string, today: Date): Date | undefined {
  const count = /^\d{1,3}$/.test(amount) ? +amount : 0;
  if (count < 1) return undefined;
  const days = /^days?$/.test(unit) ? 1 : /^weeks?$/.test(unit) ? 7 : 0;
  return days ? dayAfter(today, count * days) : undefined;
}

/** 14 dec, dec 14, 14 December 2027. Without a year, the next one to come. */
function monthDay(words: Word[], i: number, today: Date): Found | undefined {
  const first = words[i]?.key;
  const second = words[i + 1]?.key;
  if (first === undefined || second === undefined) return undefined;
  const month = MONTHS[second] ?? MONTHS[first];
  const date =
    MONTHS[second] === undefined ? dayOfMonth(second) : dayOfMonth(first);
  if (month === undefined || date === undefined) return undefined;
  const year = yearOf(words[i + 2]?.key);
  if (year !== undefined) return due(calendarDay(year, month, date), 3);
  // 29 Feb can be up to eight years away; every other day within one.
  for (let ahead = 0; ahead <= 8; ahead += 1) {
    const day = calendarDay(today.getFullYear() + ahead, month, date);
    if (day && localDay(day) >= localDay(today)) return due(day, 2);
  }
  return undefined;
}

function readDue(
  words: Word[],
  i: number,
  today: Date,
  led: boolean,
): Found | undefined {
  const key = words[i]!.key;
  const second = words[i + 1]?.key ?? '';
  return (
    due(namedDay(key, today, led) ?? isoDay(key), 1) ??
    (key === 'next' ? due(nextDay(second, today), 2) : undefined) ??
    (key === 'in'
      ? due(inDays(second, words[i + 2]?.key ?? '', today), 3)
      : undefined) ??
    monthDay(words, i, today)
  );
}

/** 14:00, 9:30, 2pm, 2:30pm: hours and minutes, or undefined. */
export function clockTime(key: string): [number, number] | undefined {
  const parts = /^(\d{1,2})(?::(\d{2}))?(am|pm)?$/.exec(key);
  if (!parts || (parts[2] === undefined && parts[3] === undefined)) {
    return undefined;
  }
  const minutes = parts[2] === undefined ? 0 : +parts[2];
  let hours = +parts[1]!;
  if (parts[3] !== undefined) {
    if (hours < 1 || hours > 12) return undefined;
    hours = (hours % 12) + (parts[3] === 'pm' ? 12 : 0);
  }
  return hours < 24 && minutes < 60 ? [hours, minutes] : undefined;
}

function readTime(words: Word[], i: number): Found | undefined {
  const time = clockTime(words[i]!.key);
  return (
    time && {
      count: 1,
      seen: { kind: 'time', hours: time[0], minutes: time[1] },
    }
  );
}

function readPriority(words: Word[], i: number): Found | undefined {
  const key = words[i]!.key;
  const priority = key.startsWith('!')
    ? PRIORITY_WORDS[key.slice(1)]
    : undefined;
  return priority && { count: 1, seen: { kind: 'priority', priority } };
}

/**
 * The project named by `#` and the words from `keys[i]` on (lower case,
 * without a trailing `,` or `.`), the longest name that fits when names
 * share words, and how many words it took.
 */
export function projectAt<P extends TaskWordsProject>(
  keys: readonly string[],
  i: number,
  projects: readonly P[],
): { count: number; project: P } | undefined {
  const first = keys[i];
  if (!first?.startsWith('#') || first.length < 2) return undefined;
  let best: { count: number; project: P } | undefined;
  for (const project of projects) {
    const name = projectWords(project.name);
    const count = name.length;
    if (count === 0 || count <= (best?.count ?? 0)) continue;
    const typed = keys.slice(i, i + count);
    typed[0] = typed[0]!.slice(1);
    if (typed.length === count && typed.every((w, n) => w === name[n])) {
      best = { count, project };
    }
  }
  return best;
}

/** A project's name as the keys `projectAt` compares typed words with. */
export const projectWords = (name: string): string[] =>
  name
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.replace(/[,.]$/, ''));

/** `#` and a project's name (see `projectAt`). */
function readProject(
  words: Word[],
  i: number,
  projects: readonly TaskWordsProject[],
): Found | undefined {
  const found = projectAt(
    words.map((w) => w.key),
    i,
    projects,
  );
  return (
    found && {
      count: found.count,
      seen: { kind: 'project', project: found.project },
    }
  );
}

/** A reader with the words that may come before what it reads. */
function withLead(
  read: (i: number, led: boolean) => Found | undefined,
  lead: ReadonlySet<string>,
  words: Word[],
  i: number,
): Found | undefined {
  const found = read(i, false);
  if (found || !lead.has(words[i]!.key) || i + 1 >= words.length) return found;
  const after = read(i + 1, true);
  return after && { ...after, count: after.count + 1 };
}

/** Each kind's reader, for the word at `i`. */
function readers(
  words: Word[],
  { projects, now }: ReadTaskWordsOptions,
): Record<TaskWordKind, (i: number) => Found | undefined> {
  const today = dayAfter(now, 0);
  return {
    due: (i) =>
      withLead(
        (at, led) => readDue(words, at, today, led),
        DATE_LEAD,
        words,
        i,
      ),
    time: (i) => withLead((at) => readTime(words, at), TIME_LEAD, words, i),
    project: (i) => readProject(words, i, projects),
    priority: (i) => readPriority(words, i),
  };
}

/**
 * The reminder's moment: the time on the due date, or without one today,
 * or tomorrow once that time has passed.
 */
function remindAt(
  { hours, minutes }: { hours: number; minutes: number },
  dueDate: string | undefined,
  now: Date,
): Date {
  const day = dueDate?.split('-').map(Number);
  const at = day
    ? new Date(day[0]!, day[1]! - 1, day[2], hours, minutes)
    : new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        hours,
        minutes,
      );
  if (!day && at.getTime() <= now.getTime()) at.setDate(at.getDate() + 1);
  return at;
}

/** What was seen, with its words, and the reminder on its day. */
function wordsRead(seen: [Seen, string][], now: Date): TaskWord[] {
  const due = seen.find(([s]) => s.kind === 'due')?.[0];
  const dueDate = due?.kind === 'due' ? due.dueDate : undefined;
  return seen.map(([s, words]) =>
    s.kind === 'time'
      ? { kind: 'time', words, remindAt: remindAt(s, dueDate, now) }
      : { ...s, words },
  );
}

function fieldsOf(read: readonly TaskWord[]): TaskWordFields {
  const fields: TaskWordFields = {};
  for (const word of read) {
    if (word.kind === 'due') fields.dueDate = word.dueDate;
    else if (word.kind === 'time')
      fields.remindAt = word.remindAt.toISOString();
    else if (word.kind === 'project') fields.projectId = word.project.id;
    else fields.priority = word.priority;
  }
  return fields;
}

/** The first kind still open that reads something at `i`. */
function firstFound(
  open: readonly TaskWordKind[],
  read: Record<TaskWordKind, (i: number) => Found | undefined>,
  i: number,
): Found | undefined {
  for (const kind of open) {
    const found = read[kind](i);
    if (found) return found;
  }
  return undefined;
}

/**
 * Reads the words in a new task's text that set its due date, reminder
 * time, project and priority: "Call Jonas tomorrow 14:00 #Cave Game !high".
 * Each kind is read once, from its first words; later ones stay in the
 * title. Words that would leave no title are not read. The text is
 * untrusted: it is read only up to `MAX_TASK_WORDS_TEXT` characters, one
 * word at a time, and every step moves on by at least one word.
 */
export function readTaskWords(
  text: string,
  options: ReadTaskWordsOptions,
): TaskWords {
  const none: TaskWords = { title: text.trim(), read: [], fields: {} };
  if (text.length > MAX_TASK_WORDS_TEXT) return none;
  const words = wordsOf(text);
  const read = readers(words, options);
  const open = TASK_WORD_KINDS.filter((kind) => !options.skip?.has(kind));
  const seen: [Seen, string][] = [];
  const kept: string[] = [];
  for (let i = 0; i < words.length;) {
    const found = firstFound(open, read, i);
    if (!found) {
      kept.push(words[i]!.text);
      i += 1;
      continue;
    }
    const used = words.slice(i, i + found.count).map((w) => w.text);
    seen.push([found.seen, used.join(' ')]);
    open.splice(open.indexOf(found.seen.kind), 1);
    i += found.count;
  }
  if (seen.length === 0 || kept.length === 0) return none;
  const found = wordsRead(seen, options.now);
  const past = found.some(
    (w) => w.kind === 'time' && w.remindAt.getTime() <= options.now.getTime(),
  );
  // A time already gone on the due date would remind at once: leave it in
  // the title instead. Read once more without times, so this ends.
  if (past) {
    const skip = new Set(options.skip).add('time');
    return readTaskWords(text, { ...options, skip });
  }
  return { title: kept.join(' '), read: found, fields: fieldsOf(found) };
}

/** Longest text `readDay` reads: a date in words is a few words long. */
const MAX_DAY_TEXT = 100;

/**
 * The day the whole of `text` names, as `YYYY-MM-DD`, read with the same
 * words as a new task's due date: "fri", "on Friday", "in 3 days",
 * "14 dec", "next month", "2027-01-05". Undefined when the text is empty,
 * too long, or holds more than a day.
 */
export function readDay(text: string, now: Date): string | undefined {
  if (text.length > MAX_DAY_TEXT) return undefined;
  const words = wordsOf(text);
  if (words.length === 0) return undefined;
  // Alone in a date field, a short weekday (sun, wed, sat) is one.
  const lead = DATE_LEAD.has(words[0]!.key) && words.length > 1 ? 1 : 0;
  const found = readDue(words, lead, dayAfter(now, 0), true);
  return found?.seen.kind === 'due' && lead + found.count === words.length
    ? found.seen.dueDate
    : undefined;
}
