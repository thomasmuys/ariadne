import type {
  RunHarness,
  RunPermissionMode,
  ScheduleRepeat,
} from '@ariadne/contracts';
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { agentRuns, projects } from './schema.ts';

// Schedules live apart from schema.ts, which is at its size budget.
// drizzle.config.ts and `openDatabase` read every schema file.

/**
 * Agent runs the host starts on its own at a set time. Deleting the project
 * deletes its schedules. `nextRunAt` is a UTC instant, null while paused.
 */
export const runSchedules = sqliteTable(
  'run_schedules',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** Null for the project's only folder. */
    folder: text('folder'),
    prompt: text('prompt').notNull(),
    harness: text('harness').$type<RunHarness>().notNull(),
    model: text('model'),
    permissionMode: text('permission_mode')
      .$type<RunPermissionMode>()
      .notNull(),
    queue: integer('queue', { mode: 'boolean' }).notNull(),
    repeat: text('repeat').$type<ScheduleRepeat>().notNull(),
    weekday: integer('weekday'),
    /** `HH:MM` in the computer's own time zone. */
    time: text('time').notNull(),
    paused: integer('paused', { mode: 'boolean' }).notNull().default(false),
    nextRunAt: text('next_run_at'),
    lastRunId: text('last_run_id').references(() => agentRuns.id, {
      onDelete: 'set null',
    }),
    lastRunAt: text('last_run_at'),
    problem: text('problem'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('run_schedules_next').on(table.nextRunAt)],
);
