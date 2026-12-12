import { z } from 'zod';
import { LabelColor } from './colors.ts';
import { FieldChoice, FieldChoiceName, oneLineName } from './custom-fields.ts';
import { PageId, PageVersionAuthor, PageVersionId } from './pages.ts';

/*
 * Databases (epic #882): a page whose subpages are its rows, or a project's
 * tasks. Each has properties (named, typed columns) and views. A task's
 * custom field is a property of its project's tasks.
 */

/**
 * What a property holds. Tasks' custom fields use the first four (a choice
 * field is a select). The last seven are set by Ariadne, never typed in: a
 * rollup sums up what related rows hold (#1140), a formula works its value
 * out from the row's other properties (#913).
 */
export const PROPERTY_TYPES = [
  'text',
  'number',
  'select',
  'date',
  'multiSelect',
  'status',
  'checkbox',
  'url',
  'email',
  'phone',
  'relation',
  'person',
  'rollup',
  'formula',
  'createdTime',
  'editedTime',
  'createdBy',
  'editedBy',
  'id',
] as const;
export const PropertyType = z.enum(PROPERTY_TYPES);
export type PropertyType = z.infer<typeof PropertyType>;

/** Each type's name in the app. */
export const PROPERTY_TYPE_NAMES: Record<PropertyType, string> = {
  text: 'Text',
  number: 'Number',
  select: 'Select',
  date: 'Date',
  multiSelect: 'Multi-select',
  status: 'Status',
  checkbox: 'Checkbox',
  url: 'URL',
  email: 'Email',
  phone: 'Phone',
  relation: 'Relation',
  person: 'Person',
  rollup: 'Rollup',
  formula: 'Formula',
  createdTime: 'Created time',
  editedTime: 'Edited time',
  createdBy: 'Created by',
  editedBy: 'Edited by',
  id: 'ID',
};

const SET_BY_ARIADNE: ReadonlySet<PropertyType> = new Set([
  'rollup',
  'formula',
  'createdTime',
  'editedTime',
  'createdBy',
  'editedBy',
  'id',
]);

/** Whether Ariadne sets a property of `type` itself, so nobody types it in. */
export const isSetByAriadne = (type: PropertyType): boolean =>
  SET_BY_ARIADNE.has(type);

/** Types whose values are choices from the property's list. */
export const hasChoices = (type: PropertyType): boolean =>
  type === 'select' || type === 'multiSelect' || type === 'status';

/**
 * Types whose values link to other things (#1139): a relation's rows, tasks
 * or pages, and a person's people. Each value is a list of their ids.
 */
export const isLinkType = (type: PropertyType): boolean =>
  type === 'relation' || type === 'person';

/**
 * Most rows, tasks or pages one relation value links, and people one person
 * value names. High enough for the other side of a two-way relation, where
 * thousands of rows can link one (#1139), and still a bound on what is read.
 */
export const MAX_LINKS = 10_000;

/**
 * What a relation links to: rows of a database, tasks (any, or one
 * project's), or any page. A relation to a database's rows or to a
 * project's tasks can have a partner, the property on the other side that
 * shows the link back (two-way); both are kept in step (#1166).
 */
export const RelationTarget = z.discriminatedUnion('to', [
  z.object({
    to: z.literal('database'),
    databaseId: z.uuid(),
    /** The other side's property, for a two-way relation. */
    partnerId: z.uuid().optional(),
  }),
  z.object({
    to: z.literal('tasks'),
    /** Only this project's tasks, whose properties rollups can read. */
    projectId: z.uuid().optional(),
    /** The other side's property, for a two-way relation. */
    partnerId: z.uuid().optional(),
  }),
  z.object({ to: z.literal('pages') }),
]);
export type RelationTarget = z.infer<typeof RelationTarget>;

/**
 * The database whose rows a relation links: a database page's id, or a
 * project's for its tasks (#1166); undefined for any task or any page.
 */
export function linkedDatabase(
  target: RelationTarget | undefined,
): string | undefined {
  if (target?.to === 'database') return target.databaseId;
  return target?.to === 'tasks' ? target.projectId : undefined;
}

/** How a number property shows its values. */
export const NUMBER_FORMATS = [
  'plain',
  'comma',
  'percent',
  'currency',
  'progress',
] as const;
export const NumberFormat = z.enum(NUMBER_FORMATS);
export type NumberFormat = z.infer<typeof NumberFormat>;

/** Where a status stands: not started, under way or finished. */
export const StatusGroup = z.enum(['todo', 'doing', 'done']);
export type StatusGroup = z.infer<typeof StatusGroup>;

/** One option of a select, multi-select or status property. */
export const PropertyChoice = FieldChoice.extend({
  color: LabelColor.optional(),
  /** A status option's group. */
  group: StatusGroup.optional(),
});
export type PropertyChoice = z.infer<typeof PropertyChoice>;

/**
 * What a rollup does with the related rows' values (#1140): shows them,
 * counts the rows or the values, or sums them up as a column's footer does.
 */
export const ROLLUP_FUNCTIONS = [
  'show',
  'count',
  'filled',
  'sum',
  'average',
  'min',
  'max',
  'range',
  'percent_checked',
] as const;
export const RollupFunction = z.enum(ROLLUP_FUNCTIONS);
export type RollupFunction = z.infer<typeof RollupFunction>;

/** Each rollup function's name in the app. */
export const ROLLUP_FUNCTION_NAMES: Record<RollupFunction, string> = {
  show: 'Show values',
  count: 'Count all',
  filled: 'Count values',
  sum: 'Sum',
  average: 'Average',
  min: 'Min',
  max: 'Max',
  range: 'Range',
  percent_checked: 'Percent checked',
};

/**
 * A rollup's set-up: which relation of its own database it reads through,
 * which property of the related rows (an id, or `title`) and what it does
 * with their values.
 */
export const RollupInput = z.object({
  relationId: z.uuid(),
  propertyId: z.string().max(100),
  function: RollupFunction,
});
export type RollupInput = z.infer<typeof RollupInput>;

/**
 * What a rollup's values are, as views filter, sort and total them: a
 * number (with the format it reads in), a date or words. The host works it
 * out from the related property each time it reads the rollup.
 */
export const RollupResult = z.object({
  type: z.enum(['number', 'date', 'text']),
  numberFormat: NumberFormat.optional(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
});
export type RollupResult = z.infer<typeof RollupResult>;

/** A rollup's set-up as stored, with what its values are when known. */
export const RollupOptions = RollupInput.extend({
  result: RollupResult.optional(),
});
export type RollupOptions = z.infer<typeof RollupOptions>;

/** A rollup's set-up alone: what its values are is worked out, never kept. */
export const rollupSetUp = (set: RollupInput): RollupInput => ({
  relationId: set.relationId,
  propertyId: set.propertyId,
  function: set.function,
});

/** Longest formula, in characters (#913). */
export const MAX_FORMULA_LENGTH = 2000;

/** A formula's words, as typed: `prop("Price") * prop("Quantity")`. */
export const FormulaExpression = z
  .string()
  .max(
    MAX_FORMULA_LENGTH,
    `A formula has at most ${MAX_FORMULA_LENGTH} characters.`,
  );

/**
 * What a formula's values are (#913), as views filter, sort and total
 * them. The host works it out from the formula and the properties it
 * reads each time it reads the formula.
 */
export const FormulaResult = z.object({
  type: z.enum(['number', 'text', 'checkbox', 'date']),
});
export type FormulaResult = z.infer<typeof FormulaResult>;

/**
 * A formula as stored: its words alone. When read, also what its values
 * are, or in plain words why it can't be worked out now (a property it
 * reads was deleted or retyped).
 */
export const FormulaOptions = z.object({
  expression: FormulaExpression,
  result: FormulaResult.optional(),
  problem: z.string().max(500).optional(),
});
export type FormulaOptions = z.infer<typeof FormulaOptions>;

/** What a property's type needs besides its name. */
export const PropertyOptions = z.object({
  /** A select's, multi-select's or status's options, in order. */
  choices: z.array(PropertyChoice).optional(),
  /** A number's format; plain when left out. */
  numberFormat: NumberFormat.optional(),
  /** A currency number's ISO code, such as EUR; EUR when left out. */
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  /** What an ID shows before its number, such as `ROW` in ROW-12. */
  idPrefix: z.string().max(10).optional(),
  /** What a relation links to. */
  relation: RelationTarget.optional(),
  /** A rollup's relation, related property and function (#1140). */
  rollup: RollupOptions.optional(),
  /**
   * A formula's words (#913). A formula that comes to a number takes a
   * number's format too.
   */
  formula: FormulaOptions.optional(),
});
export type PropertyOptions = z.infer<typeof PropertyOptions>;

export const PropertyId = z.uuid();
export type PropertyId = z.infer<typeof PropertyId>;

/** Most properties one database can have. */
export const MAX_DATABASE_PROPERTIES = 100;
/** What Ariadne says when a database has as many properties as it can. */
export const DATABASE_FULL_TEXT = `This database has ${MAX_DATABASE_PROPERTIES} properties, the most it can have. Delete one to add another.`;

/** Most options one select, multi-select or status can offer. */
export const MAX_PROPERTY_CHOICES = 100;
/** Longest text, URL, email or phone a property holds. */
export const MAX_PROPERTY_TEXT = 2000;

export const PropertyName = oneLineName('Give the property a name.', 100);

/** A property of a database: a named, typed column of its rows. */
export const Property = z.object({
  id: PropertyId,
  databaseId: PageId,
  name: z.string(),
  type: PropertyType,
  options: PropertyOptions,
});
export type Property = z.infer<typeof Property>;

/** A day (`2026-12-31`) or a day and a time (`2026-12-31T14:30`), local. */
export const DayOrTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/, 'Give a day as YYYY-MM-DD.');

/** A date property's value: a day or a range, each with or without a time. */
export const DateValue = z.object({
  start: DayOrTime,
  end: DayOrTime.optional(),
});
export type DateValue = z.infer<typeof DateValue>;

/**
 * A row's value for a property: text (also a URL, email, phone, or a
 * select's or status's choice id), a number, a checkbox's tick, a
 * multi-select's choice ids, a relation's or person's ids, or a date. A row
 * without a value has no entry.
 */
export const PropertyValue = z.union([
  z.string().max(MAX_PROPERTY_TEXT),
  z.number(),
  z.boolean(),
  z.array(z.string().max(MAX_PROPERTY_TEXT)).max(MAX_LINKS),
  DateValue,
]);
export type PropertyValue = z.infer<typeof PropertyValue>;

/** A row's values by property id. A property without a value has no entry. */
export const RowValues = z.record(z.string(), PropertyValue);
export type RowValues = z.infer<typeof RowValues>;

/** Who made or last changed a row: you, the assistant or an agent. */
export const RowAuthor = PageVersionAuthor;
export type RowAuthor = z.infer<typeof RowAuthor>;

/** A row page's properties and its values, with who made and changed it. */
export const RowProperties = z.object({
  databaseId: PageId,
  /** The database's properties, in order. */
  properties: z.array(Property),
  /** Values by property id, the ID's number included. */
  values: RowValues,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  createdBy: RowAuthor,
  editedBy: RowAuthor,
});
export type RowProperties = z.infer<typeof RowProperties>;

/** Most rows' values a property's snapshot carries. */
export const MAX_SNAPSHOT_ROWS = 50_000;

/**
 * A property as it was, with every row's value for it (#934): what deleting
 * or retyping it hands back, so Undo can put it all back.
 */
export const PropertySnapshot = z.object({
  property: Property,
  /** Its place among the database's properties, from 0. */
  position: z.number().int().min(0),
  values: z
    .array(z.object({ rowId: PageId, value: PropertyValue }))
    .max(MAX_SNAPSHOT_ROWS),
});
export type PropertySnapshot = z.infer<typeof PropertySnapshot>;

/** A number's format, as Add a property and the property menu set it. */
const NumberOptionsInput = PropertyOptions.pick({
  numberFormat: true,
  currency: true,
}).strict();

/**
 * What a new relation links to, as Add a property and agents give it:
 * `twoWay` adds a property to the other database, or to the project's
 * tasks, that shows the link back. A database id that names a project
 * links its tasks.
 */
export const RelationInput = z.discriminatedUnion('to', [
  z.object({
    to: z.literal('database'),
    databaseId: PageId,
    twoWay: z.boolean().optional(),
  }),
  z.object({
    to: z.literal('tasks'),
    projectId: z.uuid().optional(),
    twoWay: z.boolean().optional(),
  }),
  z.object({ to: z.literal('pages') }),
]);
export type RelationInput = z.infer<typeof RelationInput>;

export const DatabaseMethods = {
  /**
   * A row page's properties and values, or null when the page is not a row
   * of a database.
   */
  'databases.row': {
    params: z.object({ id: PageId }),
    result: RowProperties.nullable(),
  },
  /**
   * A row's values as a saved version of it kept them (#935), with the
   * database's properties and the row's values now, to show beside the
   * version's text. Null when the page is no row now, or the version kept
   * no values. Only values people set: Ariadne's own (times, authors, ID)
   * are not versioned.
   */
  'databases.rowVersion': {
    params: z.object({ id: PageId, versionId: PageVersionId }),
    result: z
      .object({
        properties: z.array(Property),
        values: RowValues,
        now: RowValues,
      })
      .nullable(),
  },
  /** Sets a row's value for a property; null takes it off. */
  'databases.setValue': {
    params: z.object({
      rowId: PageId,
      propertyId: PropertyId,
      value: PropertyValue.nullable(),
    }),
    result: RowProperties,
  },
  /** Adds a property at the end of a database's properties. */
  'databases.addProperty': {
    params: z.object({
      databaseId: PageId,
      name: PropertyName,
      type: PropertyType,
      /** A number's format and currency; other types take none. */
      options: NumberOptionsInput.optional(),
      /** What a relation links to; a relation needs it. */
      relation: RelationInput.optional(),
      /** What a rollup reads and does; a rollup needs it (#1140). */
      rollup: RollupInput.optional(),
      /** A formula's words; a formula needs them (#913). */
      formula: FormulaExpression.optional(),
    }),
    result: Property,
  },
  /** Adds an option to a select, multi-select or status property. */
  'databases.addChoice': {
    params: z.object({ propertyId: PropertyId, name: FieldChoiceName }),
    result: PropertyChoice,
  },
  /**
   * Renames a property, changes its type (converting its values) or a
   * number's format. Answers with what it was, for Undo, and how many
   * values the new type couldn't hold.
   */
  'databases.changeProperty': {
    params: z.object({
      propertyId: PropertyId,
      name: PropertyName.optional(),
      type: PropertyType.optional(),
      /** A number's format; with a type, the new number's. */
      options: NumberOptionsInput.optional(),
      /** A rollup's new relation, related property or function. */
      rollup: RollupInput.optional(),
      /** A formula's new words (#913). */
      formula: FormulaExpression.optional(),
    }),
    result: z.object({
      property: Property,
      /** The property and its values before a retype; null for none. */
      before: PropertySnapshot.nullable(),
      lost: z.number().int().min(0),
    }),
  },
  /** How many values changing a property to `type` would lose. */
  'databases.previewRetype': {
    params: z.object({ propertyId: PropertyId, type: PropertyType }),
    result: z.object({ lost: z.number().int().min(0) }),
  },
  /** Copies a property and its values, right after it. */
  'databases.duplicateProperty': {
    params: z.object({ propertyId: PropertyId }),
    result: Property,
  },
  /** Moves a property to place `to` (from 0); answers with the new order. */
  'databases.moveProperty': {
    params: z.object({
      propertyId: PropertyId,
      to: z.number().int().min(0),
    }),
    result: z.array(Property),
  },
  /** Deletes a property from every row; answers with it all, for Undo. */
  'databases.deleteProperty': {
    params: z.object({ propertyId: PropertyId }),
    result: PropertySnapshot,
  },
  /** Puts a deleted or retyped property back as `snapshot` holds it. */
  'databases.restoreProperty': {
    params: z.object({ snapshot: PropertySnapshot }),
    result: Property,
  },
} as const;

export const DatabaseEvents = [
  /**
   * A database's properties changed (`rows` null), or these rows' values.
   * Sent to every client, the one that made the change too.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('databases.changed'),
    data: z.object({
      databaseId: PageId,
      rows: z.array(PageId).nullable(),
    }),
  }),
] as const;
