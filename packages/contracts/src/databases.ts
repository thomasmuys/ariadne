import { z } from 'zod';
import { FieldChoice } from './custom-fields.ts';

/*
 * Databases (epic #882): a page whose subpages are its rows, or a project's
 * tasks. Each has properties (named, typed columns) and views. A task's
 * custom field is a property of its project's tasks.
 */

/**
 * What a property holds. Tasks' custom fields are the first four (a choice
 * field is a select); the property block (#933) adds the rest.
 */
export const PROPERTY_TYPES = ['text', 'number', 'select', 'date'] as const;
export const PropertyType = z.enum(PROPERTY_TYPES);
export type PropertyType = z.infer<typeof PropertyType>;

/** What a property's type needs besides its name: a select's choices. */
export const PropertyOptions = z.object({
  choices: z.array(FieldChoice).optional(),
});
export type PropertyOptions = z.infer<typeof PropertyOptions>;

/** A row's value for a property: text, a number, a choice's id or a day. */
export const PropertyValue = z.union([z.string(), z.number()]);
export type PropertyValue = z.infer<typeof PropertyValue>;
