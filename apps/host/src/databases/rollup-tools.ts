import {
  linkedDatabase,
  ROLLUP_FUNCTION_NAMES,
  ROLLUP_FUNCTIONS,
  TITLE_FIELD,
  type Property,
  type RelationTarget,
  type RollupInput,
} from '@ariadne/contracts';
import { z } from 'zod';
import { PageError } from '../page-rows.ts';
import { findProperty, sameName } from './row-input.ts';

/*
 * Rollups for agents (#1140): what add_property and change_property take to
 * set one up, by names as an agent knows them, and a rollup in words.
 */

/** What add_property and change_property take for a rollup. */
export const RollupShape = {
  rollup_relation: z
    .string()
    .max(100)
    .optional()
    .describe('For a rollup: the relation it reads through, by name or id.'),
  rollup_property: z
    .string()
    .max(100)
    .optional()
    .describe(
      'For a rollup: the related rows’ property it reads, by name or id, or title. Over tasks or pages only title.',
    ),
  rollup_function: z
    .enum(ROLLUP_FUNCTIONS)
    .optional()
    .describe(
      'For a rollup: show (the values in words), count (linked rows), filled (rows with a value), sum, average, min, max, range, or percent_checked for a checkbox.',
    ),
};

export interface RollupArgs {
  rollup_relation?: string | undefined;
  rollup_property?: string | undefined;
  rollup_function?: (typeof ROLLUP_FUNCTIONS)[number] | undefined;
}

/**
 * A rollup's set-up from a tool's words, on a database whose properties
 * are `own`; `related` reads the properties of a database a relation links.
 * Undefined when none of the words were given; `was` fills in the rest
 * when changing a rollup.
 */
export function rollupFrom(
  args: RollupArgs,
  own: readonly Property[],
  related: (databaseId: string) => readonly Property[],
  was?: RollupInput,
): RollupInput | undefined {
  const { rollup_relation, rollup_property, rollup_function } = args;
  if (!rollup_relation && !rollup_property && !rollup_function) {
    return undefined;
  }
  const relationId = rollup_relation
    ? findProperty(own, rollup_relation).id
    : was?.relationId;
  const fn = rollup_function ?? was?.function;
  if (!relationId || !fn) {
    throw new PageError(
      'A rollup needs rollup_relation, rollup_property and rollup_function.',
    );
  }
  const links = own.find((p) => p.id === relationId)?.options.relation;
  // Another relation reads other rows: their title unless told otherwise.
  const kept = relationId === was?.relationId ? was.propertyId : TITLE_FIELD;
  const propertyId =
    rollup_property === undefined
      ? kept
      : relatedId(rollup_property, links, related);
  return { relationId, propertyId, function: fn };
}

/** The related property `ref` names: title, or one of a database's. */
function relatedId(
  ref: string,
  links: RelationTarget | undefined,
  related: (databaseId: string) => readonly Property[],
): string {
  if (sameName(ref, 'title') || ref === TITLE_FIELD) return TITLE_FIELD;
  const linked = linkedDatabase(links);
  if (linked === undefined) {
    throw new PageError(
      `A rollup over ${links?.to === 'tasks' ? 'any task' : (links?.to ?? 'that relation')} reads their title: give rollup_property title.`,
    );
  }
  return findProperty(related(linked), ref).id;
}

/** A rollup in words: "; rolls up: Sum of Cost through Items". */
export function rollupSummary(
  property: Property,
  own: readonly Property[],
  related: (databaseId: string) => readonly Property[],
): string {
  const set = property.options.rollup;
  if (property.type !== 'rollup' || !set) return '';
  const relation = own.find((p) => p.id === set.relationId);
  const linked = linkedDatabase(relation?.options.relation);
  const read =
    set.propertyId === TITLE_FIELD
      ? 'title'
      : linked === undefined
        ? undefined
        : related(linked).find((p) => p.id === set.propertyId)?.name;
  const fn = ROLLUP_FUNCTION_NAMES[set.function];
  if (!relation || !read)
    return `; rolls up: ${fn}, but its relation or property is gone`;
  return `; rolls up: ${fn} of ${read} through ${relation.name}`;
}
