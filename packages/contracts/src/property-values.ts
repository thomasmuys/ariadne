import { z } from 'zod';
import { LABEL_COLORS, type LabelColor } from './colors.ts';
import {
  personName,
  personRefProblem,
  type IdentityNames,
} from './database-links.ts';
import {
  hasChoices,
  isSetByAriadne,
  MAX_LINKS,
  MAX_PROPERTY_TEXT,
  type DateValue,
  type Property,
  type PropertyChoice,
  type PropertyOptions,
  type PropertyValue,
  type RowAuthor,
} from './databases.ts';

/*
 * What each property type accepts and how its values read (#933). The host
 * checks every write with `propertyValueProblem`; the app reads typing with
 * `parsePropertyText` and shows values with the formatters, so both agree.
 */

type Shape = Pick<Property, 'name' | 'type' | 'options'>;

/** Longest email address (RFC 5321). */
const MAX_EMAIL = 254;
/** Longest phone number, spaces and signs included. */
const MAX_PHONE = 40;
/** Longest number as typed; anything longer is not one. */
const MAX_NUMBER_TEXT = 100;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+?[\d\s().-]+$/;
const WEB = /^https?:\/\/[^\s/?#]+\S*$/i;

const isDay = (text: string): boolean => z.iso.date().safeParse(text).success;

/** Whether `text` is a real day, or a real day and time (`T14:30`). */
function isDayOrTime(text: string): boolean {
  const [day = '', time] = text.split('T');
  if (!isDay(day)) return false;
  if (time === undefined) return true;
  // Exactly HH:MM: `end < start` compares the text, so the shape is fixed.
  if (!/^\d{2}:\d{2}$/.test(time)) return false;
  const [h = 99, m = 99] = time.split(':').map(Number);
  return h < 24 && m < 60;
}

function dateProblem(name: string, value: unknown): string | undefined {
  const date = value as Partial<DateValue> | null;
  const shape = `${name} takes a date.`;
  if (typeof date !== 'object' || date === null || Array.isArray(date)) {
    return shape;
  }
  const { start, end } = date;
  if (typeof start !== 'string' || !isDayOrTime(start)) return shape;
  if (end === undefined) return undefined;
  if (typeof end !== 'string' || !isDayOrTime(end)) return shape;
  if (start.includes('T') !== end.includes('T')) {
    return `${name}: give both ends a time, or neither.`;
  }
  return end < start ? `${name} must end after it starts.` : undefined;
}

function choiceProblem(property: Shape, value: unknown): string | undefined {
  const ids = new Set((property.options.choices ?? []).map((c) => c.id));
  if (property.type !== 'multiSelect') {
    return typeof value === 'string' && ids.has(value)
      ? undefined
      : `${property.name} has no such option.`;
  }
  if (!Array.isArray(value)) return `${property.name} takes options.`;
  if (new Set(value).size !== value.length) {
    return `${property.name} has an option twice.`;
  }
  return value.every((id) => typeof id === 'string' && ids.has(id))
    ? undefined
    : `${property.name} has no such option.`;
}

function textProblem(property: Shape, value: unknown): string | undefined {
  const { name, type } = property;
  if (typeof value !== 'string') return `${name} takes text.`;
  if (value.length > MAX_PROPERTY_TEXT) {
    return `${name} takes at most ${MAX_PROPERTY_TEXT.toLocaleString()} characters.`;
  }
  if (type === 'url' && !WEB.test(value)) {
    return `${name} takes a web address starting with https://.`;
  }
  if (type === 'email' && (value.length > MAX_EMAIL || !EMAIL.test(value))) {
    return `${name} takes an email address like name@example.com.`;
  }
  if (
    type === 'phone' &&
    (value.length > MAX_PHONE || !PHONE.test(value) || !/\d/.test(value))
  ) {
    return `${name} takes a phone number.`;
  }
  return undefined;
}

/** Whether `id` is a UUID, as relations link by. */
export const isUuid = (id: unknown): boolean =>
  typeof id === 'string' && z.uuid().safeParse(id).success;

/** Why a relation's or person's list of ids can't be stored, if it can't. */
function linksProblem(property: Shape, value: unknown): string | undefined {
  const { name, type } = property;
  const what = type === 'relation' ? 'links' : 'people';
  if (!Array.isArray(value)) return `${name} takes a list of ${what}.`;
  if (value.length > MAX_LINKS) {
    return `${name} takes at most ${MAX_LINKS.toLocaleString()} ${what}.`;
  }
  if (new Set(value).size !== value.length) {
    return `${name} has the same ${type === 'relation' ? 'link' : 'person'} twice.`;
  }
  if (type === 'relation') {
    return value.every(isUuid) ? undefined : `${name} links by id.`;
  }
  for (const ref of value) {
    const problem =
      typeof ref === 'string' ? personRefProblem(ref) : 'Name a person.';
    if (problem) return `${name}: ${problem}`;
  }
  return undefined;
}

/** Why `value` cannot go in `property`, or undefined if it can. */
export function propertyValueProblem(
  property: Shape,
  value: PropertyValue,
): string | undefined {
  const { name, type } = property;
  if (isSetByAriadne(type)) return `${name} is set by Ariadne.`;
  if (hasChoices(type)) return choiceProblem(property, value);
  switch (type) {
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
        ? undefined
        : `${name} takes a number.`;
    case 'checkbox':
      return typeof value === 'boolean'
        ? undefined
        : `${name} is ticked or not.`;
    case 'date':
      return dateProblem(name, value);
    case 'relation':
    case 'person':
      return linksProblem(property, value);
    default:
      return textProblem(property, value);
  }
}

/** Whether a row has nothing in a property: no value, no text, no option. */
export function isEmptyValue(value: PropertyValue | undefined): boolean {
  return (
    value === undefined ||
    value === '' ||
    value === false ||
    (Array.isArray(value) && value.length === 0)
  );
}

/** `text` as a number, reading `1,234.5`, `1.234,5`, `12,5`, `50%` and `€ 12`. */
export function parseNumber(text: string): number | undefined {
  if (text.length > MAX_NUMBER_TEXT) return undefined;
  let digits = text.replace(/[\s%€$£¥]/g, '').replace(/^[A-Za-z]{3}/, '');
  if (/^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(digits)) {
    digits = digits.replaceAll(',', '');
  } else if (/^[-+]?\d{1,3}(\.\d{3})+(,\d+)?$/.test(digits)) {
    digits = digits.replaceAll('.', '').replace(',', '.');
  } else if (/^[-+]?\d*,\d+$/.test(digits)) {
    digits = digits.replace(',', '.');
  }
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(digits)) return undefined;
  const number = Number(digits);
  return Number.isFinite(number) ? number : undefined;
}

/** A web address as typed, with `https://` added when it has no scheme. */
function webAddress(text: string): string {
  return /^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`;
}

export type ParsedText =
  { value: PropertyValue | null; problem?: undefined } | { problem: string };

/**
 * What someone typed into a text, number, URL, email or phone property, as
 * the value to store (null when blank), or why it can't be one.
 */
export function parsePropertyText(property: Shape, text: string): ParsedText {
  const typed = property.type === 'text' ? text : text.trim();
  if (typed.trim() === '') return { value: null };
  let value: PropertyValue = typed;
  if (property.type === 'number') {
    const number = parseNumber(typed);
    if (number === undefined) {
      return { problem: `${property.name} takes a number.` };
    }
    value = number;
  } else if (property.type === 'url') {
    value = webAddress(typed);
  }
  const problem = propertyValueProblem(property, value);
  return problem ? { problem } : { value };
}

const formatters = new Map<string, Intl.NumberFormat>();

/** One formatter per kind, since a long table formats a number per row. */
function formatter(
  locale: string | undefined,
  options: Intl.NumberFormatOptions,
): Intl.NumberFormat {
  const key = `${locale ?? ''}|${JSON.stringify(options)}`;
  let found = formatters.get(key);
  if (!found) {
    found = new Intl.NumberFormat(locale, options);
    formatters.set(key, found);
  }
  return found;
}

/**
 * A number as its property shows it: `1234.5`, `1,234.5`, `50%`, `€1,234.50`,
 * or for a progress bar the percent beside it. Percent and progress take
 * the number before the sign (50 is 50%).
 */
export function formatNumber(
  value: number,
  options: Pick<PropertyOptions, 'numberFormat' | 'currency'>,
  locale?: string,
): string {
  switch (options.numberFormat ?? 'plain') {
    case 'plain':
      return formatter(locale, {
        useGrouping: false,
        maximumFractionDigits: 20,
      }).format(value);
    case 'comma':
      return formatter(locale, { maximumFractionDigits: 20 }).format(value);
    case 'currency':
      return formatter(locale, {
        style: 'currency',
        currency: options.currency ?? 'EUR',
      }).format(value);
    case 'percent':
    case 'progress':
      return `${formatter(locale, { maximumFractionDigits: 2 }).format(value)}%`;
  }
}

/** How full a progress bar is, from 0 to 100. */
export const progressFill = (value: number): number =>
  Math.min(100, Math.max(0, value));

/** `14:30` from `14:30`, `1430`, `2pm`, `2.30 pm` or `9`; undefined if not a time. */
export function parseTime(text: string): string | undefined {
  const typed = text.trim().toLowerCase();
  if (typed.length > 10) return undefined;
  const match = /^(\d{1,2})(?:[:.h]?(\d{2}))?\s*(am|pm|a|p)?$/.exec(typed);
  if (!match) return undefined;
  let hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  const half = match[3]?.[0];
  if (half) {
    if (hours < 1 || hours > 12) return undefined;
    hours = (hours % 12) + (half === 'p' ? 12 : 0);
  }
  if (hours > 23 || minutes > 59) return undefined;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/** A date value in plain words for agents and search: `2026-12-11 14:30 → 2026-12-12 09:00`. */
export function dateValueText({ start, end }: DateValue): string {
  const words = (at: string) => at.replace('T', ' ');
  return end === undefined ? words(start) : `${words(start)} → ${words(end)}`;
}

/** A row's ID as it shows: `ROW-12` with a prefix, `12` without. */
export const rowIdText = (
  options: Pick<PropertyOptions, 'idPrefix'>,
  number: number,
): string => (options.idPrefix ? `${options.idPrefix}-${number}` : `${number}`);

/** Who made or changed a row, in words. */
export const ROW_AUTHOR_NAMES: Record<RowAuthor, string> = {
  user: 'You',
  ai: 'Assistant',
  agent: 'An agent',
};

/** The options of `property` that `value` picks, in the property's order. */
export function chosen(
  options: Pick<PropertyOptions, 'choices'>,
  value: PropertyValue | undefined,
): PropertyChoice[] {
  const ids = Array.isArray(value) ? value : [value];
  return (options.choices ?? []).filter((choice) => ids.includes(choice.id));
}

/** A colour for a new option: the one the fewest options have yet. */
export function nextChoiceColor(
  choices: readonly Pick<PropertyChoice, 'color'>[],
): LabelColor {
  const counts = LABEL_COLORS.map(
    (color) => choices.filter((choice) => choice.color === color).length,
  );
  const fewest = Math.min(...counts);
  return LABEL_COLORS[counts.indexOf(fewest)] ?? 'gray';
}

/** What names linked things in words, where the caller knows them. */
export interface LinkWords {
  /** A linked row's, task's or page's title, by its id. */
  title?(id: string): string | undefined;
  /** Identities' names, for a person who is one of them. */
  identities?: IdentityNames;
}

/**
 * A stored value in plain words, as search and agents read it: an option's
 * name, a formatted number, Yes for a tick, a date as `2026-12-11`, an ID
 * with its prefix, linked titles and people's names. Empty for no value.
 */
export function propertyValueText(
  property: Pick<Property, 'type' | 'options'>,
  value: PropertyValue | undefined,
  words: LinkWords = {},
): string {
  if (property.type === 'rollup') {
    // As what it comes to (#1140): a sum of prices reads in euros.
    const { type = 'text', ...format } = property.options.rollup?.result ?? {};
    return storedText({ type, options: format }, value, words);
  }
  if (property.type === 'formula') {
    // As what it comes to (#913), a number in the format it was given.
    const type = property.options.formula?.result?.type ?? 'text';
    const { numberFormat, currency } = property.options;
    const format = {
      ...(numberFormat ? { numberFormat } : {}),
      ...(currency ? { currency } : {}),
    };
    return storedText({ type, options: format }, value, words);
  }
  return storedText(property, value, words);
}

function storedText(
  property: Pick<Property, 'type' | 'options'>,
  value: PropertyValue | undefined,
  words: LinkWords,
): string {
  if (isEmptyValue(value) || value === undefined) return '';
  if (property.type === 'person' && Array.isArray(value)) {
    return value.map((ref) => personName(ref, words.identities)).join(', ');
  }
  if (property.type === 'relation' && Array.isArray(value)) {
    return value.map((id) => words.title?.(id) ?? id).join(', ');
  }
  if (hasChoices(property.type)) {
    return chosen(property.options, value)
      .map((choice) => choice.name)
      .join(', ');
  }
  if (typeof value === 'number') {
    return property.type === 'id'
      ? rowIdText(property.options, value)
      : formatNumber(value, property.options, 'en-US');
  }
  if (typeof value === 'boolean') return 'Yes';
  if (typeof value === 'object' && !Array.isArray(value)) {
    return dateValueText(value);
  }
  return String(value);
}
