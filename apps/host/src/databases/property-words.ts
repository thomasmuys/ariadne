import {
  hasChoices,
  PROPERTY_TYPE_NAMES,
  type Property,
} from '@ariadne/contracts';
import type { Databases } from './databases.ts';
import { relationSummary } from './link-tools.ts';
import { rollupSummary } from './rollup-tools.ts';

/* A database's property in words, as agents read it (#935). */

/** The properties of a database a rollup reads; none once it is no database. */
function relatedOf(databases: Databases | undefined, id: string): Property[] {
  try {
    return databases?.propertiesOf(id) ?? [];
  } catch {
    return [];
  }
}

/** A formula in words: its words, and what it gives or what is wrong. */
function formulaWords({ type, options }: Property): string {
  const set = options.formula;
  if (type !== 'formula' || !set) return '';
  const gives = set.problem
    ? `; can't be worked out: ${set.problem}`
    : set.result
      ? `; gives ${set.result.type}`
      : '';
  return `; formula: ${set.expression}${gives}`;
}

/** A property in words: its name, type, options and what it links to. */
export function describe(
  property: Property,
  titleOf: (id: string) => string,
  own: readonly Property[] = [],
  databases?: Databases,
): string {
  const type = PROPERTY_TYPE_NAMES[property.type];
  const choices = hasChoices(property.type)
    ? `; options: ${(property.options.choices ?? []).map((c) => c.name).join(', ') || 'none yet'}`
    : '';
  const format =
    (property.type === 'number' || property.type === 'formula') &&
    property.options.numberFormat
      ? `; format: ${property.options.numberFormat}`
      : '';
  const links =
    relationSummary(property, titleOf) +
    rollupSummary(property, own, (id) => relatedOf(databases, id));
  return `- ${property.name} (${type}${choices}${format}${links}${formulaWords(property)}) id: ${property.id}`;
}
