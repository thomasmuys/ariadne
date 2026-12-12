import { eq } from 'drizzle-orm';
import type { Project } from '@ariadne/contracts';
import type { WorkspaceDb } from './db/index.ts';
import { properties, views } from './db/databases-schema.ts';
import {
  agentNotes,
  projectContext,
  projectRepositories,
} from './db/project-context-schema.ts';
import { savedPrompts } from './db/prompts-schema.ts';
import { agentRuns, conversations, livePages, tasks } from './db/schema.ts';
import { runSchedules } from './db/schedules-schema.ts';

/**
 * Undo may remove a new project only while it is unused. Deleting a project
 * would unlink work and cascade to its schedules, saved prompts and settings.
 * Pages and tasks already undone are in the trash and can be restored alone.
 */
export function projectInUse(db: WorkspaceDb, project: Project): boolean {
  if (
    project.folders.length ||
    project.pinned ||
    project.ai ||
    project.identityId ||
    project.cloudRuns ||
    project.codexCloudRuns ||
    project.archivedAt
  )
    return true;
  return PROJECT_TABLES.some(
    (table) =>
      db
        .select({ id: table.projectId })
        .from(table)
        .where(eq(table.projectId, project.id))
        .get() !== undefined,
  );
}

/** Every table with a project_id; a test fails when one is missing here. */
export const PROJECT_TABLES = [
    livePages,
    tasks,
    conversations,
    agentRuns,
    projectContext,
    projectRepositories,
    agentNotes,
    runSchedules,
    savedPrompts,
    properties,
    views,
] as const;
