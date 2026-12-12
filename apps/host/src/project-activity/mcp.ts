import {
  MAX_PROJECT_ACTIVITY_PAGE,
  PROJECT_ACTIVITY_PAGE,
  projectActivityText,
  RECENT_ACTIVITY_DAYS,
  type ProjectActivityEntry,
} from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { findProject, ProjectRef, projectName } from '../mcp-projects.ts';
import { ProjectError, type ProjectStore } from '../projects.ts';
import type { ProjectActivity } from './store.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

const text = (value: string, isError = false) => ({
  content: [{ type: 'text' as const, text: value }],
  ...(isError ? { isError } : {}),
});

/** What the item is, by id, so an agent can read it with the other tools. */
function itemId(entry: ProjectActivityEntry): string {
  switch (entry.item.kind) {
    case 'page':
      return `page id: ${entry.item.pageId}`;
    case 'task':
      return `task id: ${entry.item.taskId}`;
    case 'run':
      return `run id: ${entry.item.runId}`;
  }
}

/** Lets agents and the assistant read how a project is going lately. */
export function registerActivityTools(
  server: McpServer,
  activity: ProjectActivity,
  projects: ProjectStore | undefined,
  now: () => Date = () => new Date(),
): void {
  server.registerTool(
    'read_project_activity',
    {
      title: 'Read project activity',
      description:
        'What happened in a project lately, newest first, as its home’s Activity feed shows it: pages changed (one line per page, person and day), tasks finished, and agent runs that ended, each with who did it, when (UTC) and the item’s id.',
      inputSchema: {
        project: ProjectRef,
        days: z
          .number()
          .int()
          .min(1)
          .max(365)
          .default(RECENT_ACTIVITY_DAYS)
          .describe('How many days back to look'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_PROJECT_ACTIVITY_PAGE)
          .default(PROJECT_ACTIVITY_PAGE),
      },
      annotations: { readOnlyHint: true },
    },
    ({ project: ref, days, limit }) => {
      let project;
      try {
        project = findProject(projects, ref);
      } catch (error) {
        if (error instanceof ProjectError) return text(error.message, true);
        throw error;
      }
      const since = new Date(now().getTime() - days * DAY_MS).toISOString();
      const { entries, more } = activity.list({
        projectId: project.id,
        since,
        limit,
      });
      const span = `the last ${days} ${days === 1 ? 'day' : 'days'}`;
      const older = !more
        ? ''
        : entries.length === limit
          ? '\nThere is more: ask with a larger limit.'
          : '\nThere is older activity: ask for more days.';
      if (entries.length === 0)
        return text(
          `Nothing happened in ${projectName(project)} in ${span}.${older}`,
        );
      const lines = entries.map(
        (entry) =>
          `- ${entry.at.slice(0, 16).replace('T', ' ')} ${projectActivityText(entry)} (${itemId(entry)})`,
      );
      return text(
        `Activity in ${projectName(project)} in ${span}, newest first:\n${lines.join('\n')}${older}`,
      );
    },
  );
}
