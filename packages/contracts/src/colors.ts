import { z } from 'zod';

/**
 * The colours a label, a calendar or a project's tile can have; clients map
 * each to a theme colour.
 */
export const LABEL_COLORS = [
  'gray',
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'purple',
  'pink',
] as const;
export const LabelColor = z.enum(LABEL_COLORS);
export type LabelColor = z.infer<typeof LabelColor>;
