import {
  propertyValueText,
  type LinkWords,
  type Property,
  type PropertyType,
} from '@ariadne/contracts';
import { inArray, or, eq } from 'drizzle-orm';
import { pagePropertyValues } from '../db/databases-schema.ts';
import { identities } from '../db/identities-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { pages } from '../db/schema.ts';
import { sliced } from '../page-rows.ts';
import { propertiesOf } from './row-values.ts';
import { databasesAmong } from './store.ts';

type Reader = Pick<WorkspaceDb, 'select'>;

/** The types whose words search finds a row by (#935). */
const SEARCHED: ReadonlySet<PropertyType> = new Set([
  'text',
  'select',
  'multiSelect',
  'status',
  'url',
  'email',
  'phone',
  'person',
]);

/** The rows of database `id`, those in the trash too, which keep values. */
export function rowIdsOf(tx: Reader, id: string): string[] {
  return tx
    .select({ id: pages.id })
    .from(pages)
    .where(or(eq(pages.parentId, id), eq(pages.trashedParentId, id)))
    .all()
    .map((row) => row.id);
}

/**
 * The words search finds each of pages `ids` by beside its text: its
 * option names, text, web addresses, emails, phones and people, one per
 * line, in its database's order. Empty for a page that is no row of a
 * database in use. A row in the trash keeps its words, so a restore finds it again.
 */
export function rowSearchTexts(
  tx: Reader,
  ids: readonly string[],
): Map<string, string> {
  const texts = new Map<string, string>(ids.map((id) => [id, '']));
  // A person who is one of your identities is found by its name.
  const people: LinkWords = {
    identities: new Map(
      tx
        .select({ id: identities.id, name: identities.name })
        .from(identities)
        .all()
        .map((row) => [row.id, row.name]),
    ),
  };
  const properties = new Map<string, Property[]>();
  for (const slice of sliced(ids)) {
    const parents = tx
      .select({
        id: pages.id,
        parentId: pages.parentId,
        trashedParentId: pages.trashedParentId,
      })
      .from(pages)
      .where(inArray(pages.id, slice))
      .all();
    const databaseOf = new Map(
      parents.map((p) => [p.id, p.parentId ?? p.trashedParentId]),
    );
    const parentIds = [...new Set(databaseOf.values())].filter(
      (id): id is string => id !== null,
    );
    const inUse = databasesAmong(tx, parentIds);
    for (const id of inUse) {
      if (!properties.has(id)) {
        properties.set(
          id,
          propertiesOf(tx, id).filter((p) => SEARCHED.has(p.type)),
        );
      }
    }
    const values = tx
      .select()
      .from(pagePropertyValues)
      .where(inArray(pagePropertyValues.pageId, slice))
      .all();
    const byRow = Map.groupBy(values, (row) => row.pageId);
    for (const id of slice) {
      const own = properties.get(databaseOf.get(id) ?? '') ?? [];
      const held = new Map(
        (byRow.get(id) ?? []).map((row) => [row.propertyId, row.value]),
      );
      const words = own
        .map((property) =>
          propertyValueText(property, held.get(property.id), people),
        )
        .filter((text) => text !== '');
      texts.set(id, words.join('\n'));
    }
  }
  return texts;
}
