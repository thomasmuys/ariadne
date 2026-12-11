import {
  ConnectionId,
  daySpan,
  MATCH_END,
  MATCH_START,
  runState,
  RunState,
  type Project,
} from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { findProject, ProjectRef, projectName } from '../mcp-projects.ts';
import { ProjectError, type ProjectStore } from '../projects.ts';
import type { RunSearch } from './records/search.ts';

/** What the run tools search with: the host's word index of runs. */
export type RunFinder = Pick<RunSearch, 'search'>;

/** Most runs one `find_runs` lists. */
const MAX_FOUND = 50;

const text = (value: string, isError = false) => ({
  content: [{ type: 'text' as const, text: value }],
  ...(isError ? { isError } : {}),
});

/** A snippet's matches in **bold**, as the other search tools show them. */
const bold = (snippet: string) =>
  snippet.split(MATCH_START).join('**').split(MATCH_END).join('**');

/** Run tools for agents: find past runs by words, project, agent and state. */
export function registerRunTools(
  server: McpServer,
  search: RunFinder,
  projects: ProjectStore | undefined,
): void {
  server.registerTool(
    'find_runs',
    {
      title: 'Find agent runs',
      description:
        'Find coding agent runs started from Ariadne (Claude Code, Codex, Gemini CLI and others) by words in their prompts, replies and the agent’s messages, newest first. Returns each run’s title, id, state, agent and start time, with a snippet where the words matched in **bold**. Leave out query to list the newest. Give a project, an agent, a state, or after and before to keep to runs started in those days.',
      inputSchema: {
        query: z.string().trim().max(200).optional(),
        project: ProjectRef.optional(),
        agent: ConnectionId.optional().describe(
          'Only runs on this agent connection, such as claude, codex, gemini, antigravity or copilot',
        ),
        state: RunState.optional().describe(
          'Only runs in this state: working, waiting (for a permission answer), review (changes wait for the user), queued, done, or failed',
        ),
        after: z.iso
          .date()
          .optional()
          .describe('Only runs started on this day (YYYY-MM-DD) or later.'),
        before: z.iso
          .date()
          .optional()
          .describe('Only runs started before this day (YYYY-MM-DD).'),
        limit: z.number().int().min(1).max(MAX_FOUND).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    ({ query, project: ref, agent, state, after, before, limit }) => {
      let project: Project | undefined;
      try {
        project = ref === undefined ? undefined : findProject(projects, ref);
      } catch (error) {
        if (error instanceof ProjectError) return text(error.message, true);
        throw error;
      }
      const hits = search.search({
        query: query ?? '',
        limit: limit ?? 20,
        ...(project ? { projectId: project.id } : {}),
        ...(agent ? { connection: agent } : {}),
        ...(state ? { state } : {}),
        ...daySpan({ after, before }),
      });
      if (hits.length === 0)
        return text(
          `No runs${project ? ` in ${projectName(project)}` : ''}${
            query ? ` match “${query}”` : ''
          }.`,
        );
      return text(
        hits
          .map(
            (hit) =>
              `- ${hit.title} (id: ${hit.id}) · ${runState(hit)} · ${hit.connection} · started ${hit.createdAt}${
                hit.snippet ? `\n  ${bold(hit.snippet)}` : ''
              }`,
          )
          .join('\n'),
      );
    },
  );
}
