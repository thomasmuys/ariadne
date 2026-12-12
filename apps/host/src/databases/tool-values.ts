import { z } from 'zod';
import { LINK_VALUES_HELP } from './link-tools.ts';

/*
 * Row values as database tools take them (#935, #914): by property name,
 * in words an agent can write.
 */

/** A property's value as a tool takes it. */
const Input = z.union([
  z.string().max(2000),
  z.number(),
  z.boolean(),
  z.array(z.string().max(100)).max(100),
  z.null(),
]);
export const Values = z
  .record(z.string().max(100), Input)
  .refine((values) => Object.keys(values).length <= 100, {
    error: 'Give at most 100 properties.',
  });

export const VALUES_HELP = `Values go by property name: text, a number, true or false for a checkbox, an option name for a select or status (new names are added as options), a list of option names for a multi-select, a date as 2026-12-31, 2026-12-31 14:30, or two with → between for a range, and null to clear one. ${LINK_VALUES_HELP}`;
