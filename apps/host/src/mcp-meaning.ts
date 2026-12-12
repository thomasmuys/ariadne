import { hasSpan, inSpan, daySpan, type Project } from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ProjectRef, projectName } from './mcp-projects.ts';
import type { PageStore } from './pages.ts';
import { DaySpanInput } from './search-scope.ts';
import type { MeaningFilter, MeaningSearch } from './semantic.ts';
import { meaningHitsText } from './semantic-text.ts';
import type { TaskStore } from './tasks/store.ts';

const text = (value: string) => ({
  content: [{ type: 'text' as const, text: value }],
});
const failure = (message: string) => ({ ...text(message), isError: true });

/** True for an error whose words are for the caller. */
const isBadRequest = (error: unknown): boolean =>
  error instanceof Error &&
  'code' in error &&
  (error as { code: unknown }).code === 'bad_request';

/** Agents' search by meaning over pages and tasks, when the host has a model. */
export function registerMeaningTool(
  server: McpServer,
  {
    semantic,
    pages,
    tasks,
    scope,
  }: {
    semantic: MeaningSearch;
    pages: Pick<PageStore, 'list'>;
    tasks: Pick<TaskStore, 'list'>;
    /** The project an agent named, or undefined for the whole workspace. */
    scope: (ref: string | undefined) => Project | undefined;
  },
): void {
  server.registerTool(
    'search_by_meaning',
    {
      title: 'Search by meaning',
      description:
        'Find pages and tasks about a topic even when they use other words or another language, such as “enemy spawning” finding a page about wave generation. Returns ids, titles and the passage that matched best. Use search_pages for exact words. Give a project to search only its pages and tasks, and after or before to keep to those last changed in those days.',
      inputSchema: {
        query: z.string().min(1).max(500),
        limit: z.number().int().min(1).max(50).optional(),
        project: ProjectRef.optional(),
        ...DaySpanInput,
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query, limit, project: ref, after, before }) => {
      let project;
      try {
        project = scope(ref);
      } catch (error) {
        if (isBadRequest(error)) return failure((error as Error).message);
        throw error;
      }
      const span = daySpan({ after, before });
      let keep: MeaningFilter | undefined;
      if (project || hasSpan(span)) {
        const kept = (item: { projectId: string | null; updatedAt: string }) =>
          (!project || item.projectId === project.id) &&
          inSpan(item.updatedAt, span);
        const inside = new Set([
          ...pages
            .list()
            .filter(kept)
            .map((page) => `page:${page.id}`),
          ...tasks
            .list()
            .filter(kept)
            .map((task) => `task:${task.id}`),
        ]);
        keep = (kind, id) => inside.has(`${kind}:${id}`);
      }
      const hits = await semantic.search(query, limit ?? 10, keep);
      if (hits.length === 0) {
        return text(
          `Nothing${project ? ` in ${projectName(project)}` : ''} close in meaning to “${query}”. The index may still be building.`,
        );
      }
      return text(meaningHitsText(hits));
    },
  );
}
