import {
  contactRef,
  MAX_PEOPLE_LISTED,
  ME,
  personParts,
  type Person,
} from '@ariadne/contracts';
import { desc, sql } from 'drizzle-orm';
import { calendarEvents } from '../db/calendars-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { identities } from '../db/identities-schema.ts';
import { mailMessages } from '../db/mail-schema.ts';

/*
 * Who a person property can name (#1139): you, your identities, and people
 * from mail and calendar. Ariadne is one person's app, so these are the
 * people a row is about, not people it is shared with.
 */

/** Your identities' names by id: a person who is one reads as its name. */
export function identityNames(
  tx: Pick<WorkspaceDb, 'select'>,
): Map<string, string> {
  return new Map(
    tx
      .select({ id: identities.id, name: identities.name })
      .from(identities)
      .all()
      .map((row) => [row.id, row.name]),
  );
}

/** Most mail and calendar entries read to find people, newest first. */
const SCAN = 2000;
/** Most words a search looks for. */
const MAX_WORDS = 8;

const fold = (text: string) => text.toLocaleLowerCase();

/** `text` as a LIKE pattern that matches it anywhere, `%` and `_` as typed. */
const like = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

/** Whether `person` has every word of `words` in its name or detail. */
const matches = (person: Person, words: readonly string[]) => {
  const text = fold(`${person.name}\n${person.detail}`);
  return words.every((word) => text.includes(word));
};

/** A contact ref as a person in the list. */
function contact(ref: string): Person | undefined {
  const parts = personParts(ref);
  if (parts.kind !== 'contact') return undefined;
  return {
    ref,
    name: parts.name || parts.address,
    detail: parts.name ? parts.address : '',
  };
}

/** People from mail senders, newest first, that hold the first word. */
function fromMail(db: WorkspaceDb, word: string | undefined): Person[] {
  const where = word
    ? sql`(${mailMessages.fromName} LIKE ${like(word)} ESCAPE '\\' OR ${mailMessages.fromAddress} LIKE ${like(word)} ESCAPE '\\')`
    : undefined;
  return db
    .select({ name: mailMessages.fromName, address: mailMessages.fromAddress })
    .from(mailMessages)
    .where(where)
    .orderBy(desc(mailMessages.date))
    .limit(SCAN)
    .all()
    .flatMap(({ name, address }) => {
      const found = address.trim()
        ? contact(contactRef(name, address))
        : undefined;
      return found ? [found] : [];
    });
}

/** People invited to calendar events, newest first, that hold the first word. */
function fromCalendar(db: WorkspaceDb, word: string | undefined): Person[] {
  const where = word ? sql`j.value LIKE ${like(word)} ESCAPE '\\'` : undefined;
  return db
    .select({ entry: sql<string>`j.value` })
    .from(sql`${calendarEvents}, json_each(${calendarEvents.attendees}) AS j`)
    .where(where)
    .orderBy(desc(calendarEvents.start))
    .limit(SCAN)
    .all()
    .flatMap(({ entry }) => {
      if (typeof entry !== 'string' || !entry.trim()) return [];
      const parts = personParts(entry.trim());
      if (parts.kind !== 'contact') return [];
      const found = contact(contactRef(parts.name, parts.address));
      return found ? [found] : [];
    });
}

/**
 * People a person property can name, best first: you, your identities,
 * then mail and calendar people with every word of `search`, each address
 * once, at most `MAX_PEOPLE_LISTED` of those.
 */
export function listPeople(db: WorkspaceDb, search = ''): Person[] {
  const words = fold(search).split(/\s+/).filter(Boolean).slice(0, MAX_WORDS);
  const own: Person[] = [
    { ref: ME, name: 'You', detail: 'You' },
    ...[...identityNames(db)].map(([id, name]) => ({
      ref: `identity:${id}`,
      name,
      detail: 'Identity',
    })),
  ].filter((person) => matches(person, words));
  const seen = new Set<string>();
  const others: Person[] = [];
  for (const person of [
    ...fromMail(db, words[0]),
    ...fromCalendar(db, words[0]),
  ]) {
    if (others.length >= MAX_PEOPLE_LISTED) break;
    const key = fold(person.detail || person.name);
    if (seen.has(key) || !matches(person, words)) continue;
    seen.add(key);
    others.push(person);
  }
  return [...own, ...others];
}
