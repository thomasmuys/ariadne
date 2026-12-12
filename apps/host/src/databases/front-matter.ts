import {
  chosen,
  propertyValueText,
  ROW_AUTHOR_NAMES,
  type Property,
  type PropertyType,
  type PropertyValue,
  type RowProperties,
} from '@ariadne/contracts';
import { PageError } from '../page-rows.ts';

/*
 * A row's properties as front matter at the top of its Markdown (#935):
 * one `Name: value` line each between `---` lines, a small part of YAML.
 * Values are written so they read back the same: numbers in full, dates as
 * `2026-12-11` or `2026-12-11 14:30 → 2026-12-12`, a multi-select as
 * `[One, Two]`, and anything YAML could take for something else in double
 * quotes. Front matter comes from agents, so reading it is capped and every
 * loop moves on by a line.
 */

/** What front matter gives for a property: words, a list, or nothing. */
export type FrontValue = string | string[] | null;

/** Longest front matter read, and most lines in it. */
const MAX_FRONT_MATTER = 64_000;
const MAX_LINES = 400;

/** Words YAML would read as something other than these words. */
const PLAIN = /^[^\s"'[\]{}#&*!|>%@`,?:-][^\n]*$/u;
const PLAIN_ITEM = /^[^\s"'[\]{}#&*!|>%@`,?:-][^\n,[\]]*$/u;
/** Words YAML reads as nothing or as a yes or no, so they are quoted. */
const RESERVED = /^(?:~|null|Null|NULL|true|True|TRUE|false|False|FALSE)$/u;

/** `text` as front matter writes it: bare when it reads back the same. */
function scalar(text: string, pattern = PLAIN): string {
  const bare =
    pattern.test(text) &&
    !RESERVED.test(text) &&
    text.trimEnd() === text &&
    !text.includes(': ') &&
    !text.includes(' #') &&
    !text.endsWith(':') &&
    !/[\p{Cc}]/u.test(text);
  return bare ? text : JSON.stringify(text);
}

/** Types whose values are lists: `[One, Two]`. */
const LISTS: ReadonlySet<PropertyType> = new Set([
  'multiSelect',
  'relation',
  'person',
]);

/**
 * A list as front matter writes it: a multi-select's option names, a
 * relation's ids and a person property's people as stored, so they read
 * back as they were.
 */
function listText(property: Property, value: PropertyValue | undefined) {
  const items =
    property.type === 'multiSelect'
      ? chosen(property.options, value).map((c) => c.name)
      : Array.isArray(value)
        ? value
        : [];
  const written = items.map((item) => scalar(item, PLAIN_ITEM));
  return written.length > 0 ? `[${written.join(', ')}]` : '';
}

/** One property's value as its front matter line writes it. */
function valueText(
  property: Property,
  value: PropertyValue | undefined,
  row: RowProperties,
): string {
  if (LISTS.has(property.type)) return listText(property, value);
  switch (property.type) {
    case 'checkbox':
      return value === true ? 'true' : 'false';
    case 'createdTime':
      return row.createdAt;
    case 'editedTime':
      return row.updatedAt;
    case 'createdBy':
      return ROW_AUTHOR_NAMES[row.createdBy];
    case 'editedBy':
      return ROW_AUTHOR_NAMES[row.editedBy];
    case 'number':
      return typeof value === 'number' ? String(value) : '';
    default: {
      const text = propertyValueText(property, value);
      return text === '' ? '' : scalar(text);
    }
  }
}

/** A row's properties as front matter, ending in a blank line. */
export function writeFrontMatter(row: RowProperties): string {
  if (row.properties.length === 0) return '';
  const lines = row.properties.map((property) => {
    const value = valueText(property, row.values[property.id], row);
    const name = scalar(property.name);
    return value === '' ? `${name}:` : `${name}: ${value}`;
  });
  return `---\n${lines.join('\n')}\n---\n\n`;
}

/** A double-quoted string at the start of `text`, and what follows it. */
function quoted(text: string): { value: string; rest: string } | undefined {
  // Each pass takes at least one character.
  for (let end = 1; end < text.length; end += 1) {
    if (text[end] === '\\') {
      end += 1;
      continue;
    }
    if (text[end] !== '"') continue;
    try {
      const value: unknown = JSON.parse(text.slice(0, end + 1));
      if (typeof value !== 'string') return undefined;
      return { value, rest: text.slice(end + 1) };
    } catch {
      // Not JSON: YAML escapes it doesn't know.
      return undefined;
    }
  }
  return undefined;
}

/** A single-quoted YAML string, whose only escape is `''`. */
function singleQuoted(text: string): string | undefined {
  if (text.length < 2 || !text.startsWith("'") || !text.endsWith("'")) {
    return undefined;
  }
  const inner = text.slice(1, -1);
  return /(^|[^'])'([^']|$)/.test(inner)
    ? undefined
    : inner.replaceAll("''", "'");
}

/** One plain, single- or double-quoted value; undefined when it isn't one. */
function word(text: string): string | undefined {
  const trimmed = text.trim();
  if (trimmed.startsWith('"')) {
    const found = quoted(trimmed);
    return found?.rest.trim() === '' ? found.value : undefined;
  }
  if (trimmed.startsWith("'")) return singleQuoted(trimmed);
  return trimmed;
}

/** `[One, "Two, three"]` as its items; undefined when it isn't a list. */
function list(text: string): string[] | undefined {
  if (!text.endsWith(']')) return undefined;
  const items: string[] = [];
  let rest = text.slice(1, -1).trim();
  // Each pass takes an item and its comma, or ends.
  while (rest !== '') {
    let item: string | undefined;
    if (rest.startsWith('"')) {
      const found = quoted(rest);
      if (!found) return undefined;
      item = found.value;
      rest = found.rest.trim();
    } else {
      const comma = rest.indexOf(',');
      item = word(comma === -1 ? rest : rest.slice(0, comma));
      rest = comma === -1 ? '' : rest.slice(comma);
    }
    if (item === undefined) return undefined;
    items.push(item);
    if (rest === '') break;
    if (!rest.startsWith(',')) return undefined;
    rest = rest.slice(1).trim();
  }
  return items;
}

/** One `Name: value` line; undefined when the line is not one. */
function field(line: string): [string, FrontValue] | undefined {
  let name: string | undefined;
  let rest: string;
  if (line.startsWith('"')) {
    const found = quoted(line);
    if (!found?.rest.startsWith(':')) return undefined;
    name = found.value;
    rest = found.rest.slice(1);
  } else {
    const colon = line.indexOf(':');
    if (colon <= 0) return undefined;
    name = line.slice(0, colon).trim();
    rest = line.slice(colon + 1);
  }
  if (rest !== '' && !/^\s/.test(rest)) return undefined;
  const text = rest.trim();
  if (text === '' || text === '~' || text === 'null') return [name, null];
  if (text.startsWith('[')) {
    const items = list(text);
    return items && [name, items];
  }
  const value = word(text);
  return value === undefined ? undefined : [name, value];
}

/**
 * The front matter at the top of `markdown`, and the Markdown after it.
 * Undefined when it has none: no `---` first line, no closing `---` line
 * near enough, or a line between them that is not `Name: value`, as a
 * page that starts with a dividing line may.
 */
export function readFrontMatter(
  markdown: string,
): { fields: Map<string, FrontValue>; body: string } | undefined {
  const text = markdown.replace(/^\uFEFF/, '');
  if (!/^---[ \t]*\r?\n/.test(text)) return undefined;
  const head = text.slice(0, MAX_FRONT_MATTER).split(/\r?\n/);
  const fields = new Map<string, FrontValue>();
  for (let at = 1; at < Math.min(head.length, MAX_LINES); at += 1) {
    const line = head[at] ?? '';
    if (/^(---|\.\.\.)[ \t]*$/.test(line)) {
      const body = head.slice(at + 1).join('\n');
      const whole = text.length > MAX_FRONT_MATTER;
      return {
        fields,
        // The cut fell inside the body: take the body from the full text.
        body: whole
          ? text
              .split(/\r?\n/)
              .slice(at + 1)
              .join('\n')
          : body,
      };
    }
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    const found = field(line);
    if (!found) return undefined;
    if (fields.has(found[0])) {
      throw new PageError(`The front matter names ${found[0]} twice.`);
    }
    fields.set(...found);
  }
  return undefined;
}
