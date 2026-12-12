import {
  hasChoices,
  PROPERTY_TYPE_NAMES,
  type Property,
} from '@ariadne/contracts';
import type { Databases } from './databases.ts';
import { relationSummary } from './link-tools.ts';
import { rollupSummary } from './rollup-tools.ts';

/* A database's property in words, as agents read it (#935). */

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
    property.type === 'number' && property.options.numberFormat
      ? `; format: ${property.options.numberFormat}`
      : '';
  const links =
    relationSummary(property, titleOf) +
    rollupSummary(property, own, (id) => databases?.propertiesOf(id) ?? []);
  return `- ${property.name} (${type}${choices}${format}${links}) id: ${property.id}`;
}
