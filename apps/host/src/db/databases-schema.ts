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
  PropertyOptions,
  PropertyType,
  PropertyValue,
  SavedViewSettings,
} from '@ariadne/contracts';
import { pages, projects, tasks } from './schema.ts';

// Databases, properties and views live apart from schema.ts, which is at its
// size budget. drizzle.config.ts and `openDatabase` read every schema file.

/**
 * Pages that are databases: their subpages are its rows (epic #882). A page
 * turned back into a page keeps its row here, with `turnedOffAt` set, so its
 * properties and views come back with Undo; `DatabaseStore` deletes it
 * hourly once `TRASH_DAYS` have passed.
 */
export const databases = sqliteTable(
  'databases',
  {
    pageId: text('page_id')
      .primaryKey()
      .references(() => pages.id, { onDelete: 'cascade' }),
    createdAt: text('created_at').notNull(),
    turnedOffAt: text('turned_off_at'),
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
 * Each task's values for its project's properties, as JSON. A value goes
 * when its task or property is deleted.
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
 * Saved layouts with their filters, sort and columns, as JSON: a project's
 * task views, all tasks' (no owner) or, later, a database's. Deleting the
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
      .$type<SavedViewSettings>()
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
