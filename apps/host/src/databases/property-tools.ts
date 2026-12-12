import {
  hasChoices,
  NUMBER_FORMATS,
  PageId,
  PROPERTY_TYPE_NAMES,
  PropertyName,
  PropertyType,
  FormulaExpression,
} from '@ariadne/contracts';
import { FORMULA_FUNCTIONS } from '@ariadne/database';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { AGENT_ORIGIN } from '../origins.ts';
import { PageError } from '../page-rows.ts';
import type { Databases } from './databases.ts';
import { RelationShape, relationFrom } from './link-tools.ts';
import { describe } from './property-words.ts';
import { rollupFrom, RollupShape, type RollupArgs } from './rollup-tools.ts';
import { findProperty } from './row-input.ts';

/*
 * Properties for agents and the assistant (#935): add, change and delete a
 * database's properties, rollups (#1140) and formulas (#913) included,
 * through the same stores as the app.
 */

const text = (value: string) => ({
  content: [{ type: 'text' as const, text: value }],
});

interface ToolContext {
  databases: Databases;
  /** Turns expected failures into answers for the model. */
  guard: <A>(
    run: (args: A) => ReturnType<typeof text>,
  ) => (args: A) => ReturnType<typeof text>;
  titleOf: (id: string) => string;
}

/** What add_property and change_property take for a formula. */
const FormulaShape = {
  formula: FormulaExpression.optional().describe(
    'For a formula: its words, reading the row’s properties with prop("Name"), like prop("Price") * prop("Quantity"), if(prop("Done"), "✓", "") or dateBetween(prop("Due"), today(), "days"). Operators + - * / % ^, == != < <= > >=, and, or, not, test ? a : b. Functions: ' +
      FORMULA_FUNCTIONS.map((fn) => fn.usage).join(', ') +
      '.',
  ),
};

export function addProperty(
  server: McpServer,
  { databases, guard, titleOf }: ToolContext,
): void {
  server.registerTool(
    'add_property',
    {
      title: 'Add property',
      description:
        'Add a property at the end of a database’s properties; give a project’s id as database_id to add one to its tasks. Types: text, number, select, multiSelect, status, date, checkbox, url, email, phone, relation, person, rollup, formula, createdTime, editedTime, createdBy, editedBy, id. A select or multi-select can start with options; a number can have a format; a relation needs links_to, and to a database’s rows or a project’s tasks can be two_way; a rollup sums up what a relation links and needs rollup_relation, rollup_property and rollup_function; a formula works each row’s value out from its other properties and needs formula (a formula that gives a number can have a format too).',
      inputSchema: {
        database_id: PageId,
        name: PropertyName,
        type: PropertyType,
        options: z.array(z.string().max(100)).max(100).optional(),
        number_format: z.enum(NUMBER_FORMATS).optional(),
        currency: z
          .string()
          .regex(/^[A-Z]{3}$/)
          .optional(),
        ...RelationShape,
        ...RollupShape,
        ...FormulaShape,
      },
    },
    guard(
      ({
        database_id,
        name,
        type,
        options,
        number_format,
        currency,
        links_to,
        two_way,
        formula,
        ...rollup
      }: RollupArgs & {
        formula?: string | undefined;
        links_to?: string | undefined;
        two_way?: boolean | undefined;
        database_id: string;
        name: string;
        type: PropertyType;
        options?: string[] | undefined;
        number_format?: (typeof NUMBER_FORMATS)[number] | undefined;
        currency?: string | undefined;
      }) => {
        if (
          (number_format || currency) &&
          type !== 'number' &&
          type !== 'formula'
        ) {
          throw new PageError('Only a number or a formula has a format.');
        }
        if (options?.length && !hasChoices(type)) {
          throw new PageError(
            `A ${PROPERTY_TYPE_NAMES[type]} property has no options.`,
          );
        }
        const property = databases.rows.addProperty(
          database_id,
          {
            name,
            type,
            options: {
              ...(number_format ? { numberFormat: number_format } : {}),
              ...(currency ? { currency } : {}),
            },
            choices: options,
            relation: relationFrom(links_to, two_way),
            formula,
            rollup: rollupFrom(
              rollup,
              databases.propertiesOf(database_id),
              (id) => databases.propertiesOf(id),
            ),
          },
          AGENT_ORIGIN,
        );
        return text(
          `Added ${property.name} to ${titleOf(database_id)} (id: ${property.id}).`,
        );
      },
    ),
  );
}

export function changeProperty(
  server: McpServer,
  { databases, guard, titleOf }: ToolContext,
): void {
  server.registerTool(
    'change_property',
    {
      title: 'Change property',
      description:
        'Rename a database’s property, change its type (values that fit carry over; the answer says how many could not), a number’s or formula’s format, what a rollup reads and does, or a formula’s words. Renaming a property keeps the formulas that read it working. Name the property by its name or id.',
      inputSchema: {
        database_id: PageId,
        property: z.string().max(100),
        name: PropertyName.optional(),
        type: PropertyType.optional(),
        number_format: z.enum(NUMBER_FORMATS).optional(),
        currency: z
          .string()
          .regex(/^[A-Z]{3}$/)
          .optional(),
        ...RollupShape,
        ...FormulaShape,
      },
    },
    guard(
      ({
        database_id,
        property: ref,
        name,
        type,
        number_format,
        currency,
        formula,
        ...rollup
      }: RollupArgs & {
        formula?: string | undefined;
        database_id: string;
        property: string;
        name?: string | undefined;
        type?: PropertyType | undefined;
        number_format?: (typeof NUMBER_FORMATS)[number] | undefined;
        currency?: string | undefined;
      }) => {
        const properties = databases.propertiesOf(database_id);
        const property = findProperty(properties, ref);
        const format = number_format || currency;
        const set = rollupFrom(
          rollup,
          properties,
          (id) => databases.propertiesOf(id),
          property.options.rollup,
        );
        const { property: changed, lost } = databases.properties.change(
          property.id,
          {
            name,
            type,
            ...(format
              ? {
                  options: {
                    ...(number_format ? { numberFormat: number_format } : {}),
                    ...(currency ? { currency } : {}),
                  },
                }
              : {}),
            ...(set ? { rollup: set } : {}),
            formula,
          },
          AGENT_ORIGIN,
        );
        const losing =
          lost > 0
            ? ` ${lost} ${lost === 1 ? 'row’s value' : 'rows’ values'} did not fit the new type and were cleared.`
            : '';
        return text(
          `Changed ${property.name}: now ${describe(changed, titleOf, properties, databases).slice(2)}.${losing}`,
        );
      },
    ),
  );
}

export function deleteProperty(
  server: McpServer,
  { databases, guard, titleOf }: ToolContext,
): void {
  server.registerTool(
    'delete_property',
    {
      title: 'Delete property',
      description:
        'Delete a property from a database and its value from every row. Name it by its name or id.',
      inputSchema: { database_id: PageId, property: z.string().max(100) },
      annotations: { destructiveHint: true, idempotentHint: false },
    },
    guard(
      ({
        database_id,
        property: ref,
      }: {
        database_id: string;
        property: string;
      }) => {
        const { properties } = databases.table(database_id);
        const property = findProperty(properties, ref);
        const { values } = databases.properties.delete(
          property.id,
          AGENT_ORIGIN,
        );
        return text(
          `Deleted ${property.name} from ${titleOf(database_id)}, with its values in ${values.length} ${values.length === 1 ? 'row' : 'rows'}.`,
        );
      },
    ),
  );
}
