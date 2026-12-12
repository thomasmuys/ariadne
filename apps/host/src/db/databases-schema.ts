import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
import type {
  DatabaseViewSettings,
  PropertyOptions,
  PropertyType,
  PropertyValue,
  RowAuthor,
  SavedViewSettings,
} from '@ariadne/contracts';
import { pages, projects, tasks } from './schema.ts';

// Databases, properties and views live apart from schema.ts, which is at its
// size budget. drizzle.config.ts and `openDatabase` read every schema file.

/**
 * Pages that are databases: their subpages are its rows (epic #882). A page
 * turned back into a page keeps its row here, with `turnedOffAt` set, so its
 * properties and views come back with Undo; `DatabaseStore` deletes it
 * hourly once `TRASH_DAYS` have passed. `defaultTemplateId` is the row
 * template New starts from (#914): one of its subpages marked a template.
 */
export const databases = sqliteTable(
  'databases',
  {
    pageId: text('page_id')
      .primaryKey()
      .references(() => pages.id, { onDelete: 'cascade' }),
    createdAt: text('created_at').notNull(),
    turnedOffAt: text('turned_off_at'),
    defaultTemplateId: text('default_template_id').references(() => pages.id, {
      onDelete: 'set null',
    }),
  },
  (table) => [index('databases_turned_off').on(table.turnedOffAt)],
);

/**
 * Named, typed columns: a project's task properties (once custom fields) or
 * a database's. Exactly one owner is set. Options hold what the type needs,
 * such as a select's choices, as JSON.
 */
export const properties = sqliteTable(
  'properties',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').references(() => projects.id, {
      onDelete: 'cascade',
    }),
    databaseId: text('database_id').references(() => databases.pageId, {
      onDelete: 'cascade',
    }),
    name: text('name').notNull(),
    type: text('type').$type<PropertyType>().notNull(),
    options: text('options', { mode: 'json' })
      .$type<PropertyOptions>()
      .notNull(),
    position: integer('position').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('properties_project').on(table.projectId),
    index('properties_database').on(table.databaseId),
    check(
      'properties_one_owner',
      sql`(${table.projectId} IS NULL) <> (${table.databaseId} IS NULL)`,
    ),
  ],
);

/**
 * Each task's values for its project's properties, as JSON, in a database
 * row's shapes (#1162). A value goes when its task or property is deleted.
 */
export const taskPropertyValues = sqliteTable(
  'task_property_values',
  {
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    propertyId: text('property_id')
      .notNull()
      .references(() => properties.id, { onDelete: 'cascade' }),
    value: text('value', { mode: 'json' }).$type<PropertyValue>().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.propertyId] }),
    index('task_property_values_property').on(table.propertyId),
  ],
);

/**
 * Each row page's values for its database's properties, as JSON (#933),
 * the ID's number included. A value goes when its page or property is
 * deleted; a trashed row keeps its values.
 */
export const pagePropertyValues = sqliteTable(
  'page_property_values',
  {
    pageId: text('page_id')
      .notNull()
      .references(() => pages.id, { onDelete: 'cascade' }),
    propertyId: text('property_id')
      .notNull()
      .references(() => properties.id, { onDelete: 'cascade' }),
    value: text('value', { mode: 'json' }).$type<PropertyValue>().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.pageId, table.propertyId] }),
    index('page_property_values_property').on(table.propertyId),
  ],
);

/**
 * Who made each page and who changed it last: you, the assistant or an
 * agent, for the Created by and Edited by properties. Pages made before
 * this table have no row and read as yours.
 */
export const pageAuthors = sqliteTable('page_authors', {
  pageId: text('page_id')
    .primaryKey()
    .references(() => pages.id, { onDelete: 'cascade' }),
  createdBy: text('created_by').$type<RowAuthor>().notNull(),
  editedBy: text('edited_by').$type<RowAuthor>().notNull(),
});

/**
 * Saved layouts with their filters, sort and columns, as JSON: a project's
 * task views, all tasks' (no owner) or a database's (#997). Deleting the
 * owner deletes its views.
 */
export const views = sqliteTable(
  'views',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').references(() => projects.id, {
      onDelete: 'cascade',
    }),
    databaseId: text('database_id').references(() => databases.pageId, {
      onDelete: 'cascade',
    }),
    name: text('name').notNull(),
    settings: text('settings', { mode: 'json' })
      .$type<SavedViewSettings | DatabaseViewSettings>()
      .notNull(),
    position: integer('position').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('views_project').on(table.projectId),
    index('views_database').on(table.databaseId),
    check(
      'views_at_most_one_owner',
      sql`${table.projectId} IS NULL OR ${table.databaseId} IS NULL`,
    ),
  ],
);
