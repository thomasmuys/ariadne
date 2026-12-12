import {
  contactRef,
  isUuid,
  MAX_PERSON_REF,
  ME,
  personParts,
  type LinkWords,
  type Property,
  type RelationTarget,
} from '@ariadne/contracts';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { pages, tasks } from '../db/schema.ts';
import { live, PageError, sliced } from '../page-rows.ts';
import { identityNames } from './people.ts';
import { rowsUnder } from './row-pages.ts';
import type { InputValue } from './row-input.ts';

/*
 * Relations and people as agents and front matter give them (#1139): rows,
 * tasks and pages by id or title (a task also as T-12), and people as you,
 * an identity's name, an address or `Name <address>`.
 */

type Reader = Pick<WorkspaceDb, 'select'>;

/** The items `input` gives, trimmed, blanks left out. */
function itemsOf(property: Property, input: InputValue): string[] {
  if (input === null) return [];
  if (typeof input !== 'string' && !Array.isArray(input)) {
    throw new PageError(`${property.name} takes a list of names or ids.`);
  }
  return (Array.isArray(input) ? input : [input])
    .map((item) => item.trim())
    .filter(Boolean);
}

/** What `title` names among `candidates`: one id, or why not. */
function oneNamed(
  property: Property,
  title: string,
  candidates: readonly { id: string; title: string }[],
): string {
  const fold = title.toLocaleLowerCase();
  const found = candidates.filter((c) => c.title.toLocaleLowerCase() === fold);
  if (found.length === 1 && found[0]) return found[0].id;
  throw new PageError(
    found.length === 0
      ? `${property.name} found nothing called ${title}. Give its id.`
      : `${property.name} found ${found.length} called ${title}. Give its id.`,
  );
}

/** Ids for the titles among `refs`, looked up where `target` links. */
function idsByTitle(
  tx: Reader,
  target: RelationTarget,
  titles: readonly string[],
): { id: string; title: string }[] {
  const folded = [...new Set(titles.map((t) => t.toLocaleLowerCase()))];
  const found: { id: string; title: string }[] = [];
  for (const slice of sliced(folded)) {
    if (target.to === 'tasks') {
      found.push(
        ...tx
          .select({ id: tasks.id, title: tasks.title })
          .from(tasks)
          .where(
            and(
              sql`lower(${tasks.title}) IN ${slice}`,
              inProject(target.projectId),
            ),
          )
          .all(),
      );
      continue;
    }
    found.push(
      ...tx
        .select({ id: pages.id, title: pages.title })
        .from(pages)
        .where(
          and(
            live,
            sql`lower(${pages.title}) IN ${slice}`,
            target.to === 'database' ? rowsUnder(target.databaseId) : undefined,
          ),
        )
        .all(),
    );
  }
  return found;
}

/** Tasks of `projectId` only, when the relation names one. */
function inProject(projectId: string | undefined) {
  return projectId === undefined ? undefined : eq(tasks.projectId, projectId);
}

/** Tasks by their `T-12` key, of `projectId` when given. */
function idsByKey(
  tx: Reader,
  keys: readonly string[],
  projectId: string | undefined,
): Map<string, string> {
  const numbers = keys.map((key) => Number(/^t-(\d+)$/i.exec(key)?.[1]));
  const found = new Map<string, string>();
  for (const slice of sliced(numbers.filter(Number.isInteger))) {
    for (const row of tx
      .select({ id: tasks.id, number: tasks.number })
      .from(tasks)
      .where(and(inArray(tasks.number, slice), inProject(projectId)))
      .all()) {
      found.set(`t-${row.number}`, row.id);
    }
  }
  return found;
}

/** A relation's input as the ids it links, each once. */
function relationInput(
  tx: Reader,
  property: Property,
  input: InputValue,
): string[] {
  const target = property.options.relation;
  if (!target) throw new PageError(`${property.name} links nowhere.`);
  const items = itemsOf(property, input);
  const keys =
    target.to === 'tasks'
      ? idsByKey(tx, items, target.projectId)
      : new Map<string, string>();
  const named = items.filter(
    (item) => !isUuid(item) && !keys.has(item.toLocaleLowerCase()),
  );
  const candidates = named.length > 0 ? idsByTitle(tx, target, named) : [];
  const ids = items.map((item) =>
    isUuid(item)
      ? item.toLowerCase()
      : (keys.get(item.toLocaleLowerCase()) ??
        oneNamed(property, item, candidates)),
  );
  return [...new Set(ids)];
}

/** A person property's input as people refs, each once. */
function personInput(
  tx: Reader,
  property: Property,
  input: InputValue,
): string[] {
  const items = itemsOf(property, input);
  const known = [...identityNames(tx)];
  const refs = items.map((item) => {
    if (/^(me|you)$/i.test(item)) return ME;
    const identity =
      known.find(([id]) => `identity:${id}` === item) ??
      known.find(
        ([, name]) => name.toLocaleLowerCase() === item.toLocaleLowerCase(),
      );
    if (identity) return `identity:${identity[0]}`;
    if (item.length > MAX_PERSON_REF) {
      throw new PageError(`${property.name}: that person's name is too long.`);
    }
    const parts = personParts(item);
    if (parts.kind !== 'contact') {
      throw new PageError(
        `${property.name}: that identity is not one of yours.`,
      );
    }
    // Someone new is named by address, as in the app, so a typo adds no one.
    if (!parts.address) {
      throw new PageError(
        `${property.name}: no one is called ${item}. Give an email address, or find people with list_people.`,
      );
    }
    return contactRef(parts.name, parts.address);
  });
  return [...new Set(refs)];
}

/** A relation's or person's input as the value to store, null for none. */
export function linkInput(
  tx: Reader,
  property: Property,
  input: InputValue,
): string[] | null {
  const items =
    property.type === 'relation'
      ? relationInput(tx, property, input)
      : personInput(tx, property, input);
  return items.length > 0 ? items : null;
}

/**
 * Names for the links among `rows`' values: rows' and pages' titles, tasks
 * as `T-12 Title`, and identities' names, as agents and search read them.
 */
export function linkWords(
  tx: Reader,
  rows: readonly { values: Readonly<Record<string, unknown>> }[],
): Required<LinkWords> {
  const ids = new Set<string>();
  for (const row of rows) {
    for (const value of Object.values(row.values)) {
      if (!Array.isArray(value)) continue;
      for (const item of value)
        if (typeof item === 'string' && isUuid(item)) ids.add(item);
    }
  }
  const titles = new Map<string, string>();
  for (const slice of sliced([...ids])) {
    for (const page of tx
      .select({ id: pages.id, title: pages.title })
      .from(pages)
      .where(inArray(pages.id, slice))
      .all()) {
      titles.set(page.id, page.title.trim() || 'Untitled');
    }
    for (const task of tx
      .select({ id: tasks.id, number: tasks.number, title: tasks.title })
      .from(tasks)
      .where(inArray(tasks.id, slice))
      .all()) {
      titles.set(task.id, `T-${task.number} ${task.title}`.trim());
    }
  }
  return { title: (id) => titles.get(id), identities: identityNames(tx) };
}
