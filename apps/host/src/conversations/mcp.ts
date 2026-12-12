import {
  daySpan,
  MATCH_END,
  MATCH_START,
  type Project,
} from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { DaySpanInput } from '../search-scope.ts';
import { conversationLinkMarkdown } from '../markdown/chips.ts';
import { findProject, ProjectRef, projectName } from '../mcp-projects.ts';
import { ProjectError, type ProjectStore } from '../projects.ts';
import type { Conversations } from './conversations.ts';
import type { ConversationSearch } from './search.ts';

/** What the conversation tools search with: the host's word index. */
export type ConversationFinder = Pick<ConversationSearch, 'search'>;

/** What moves a conversation into a project, as the app's Move to project does. */
export type ConversationMover = Pick<Conversations, 'move'>;

/** Most conversations one `find_conversations` lists. */
const MAX_FOUND = 50;

const text = (value: string, isError = false) => ({
  content: [{ type: 'text' as const, text: value }],
  ...(isError ? { isError: true } : {}),
});

/** Whether `error` has words for the caller (a project or conversation not found). */
const forCaller = (error: unknown): error is Error =>
  error instanceof ProjectError ||
  (error instanceof Error &&
    (error as { code?: unknown }).code === 'bad_request');

/** A snippet's matches in **bold**, as the other search tools show them. */
const bold = (snippet: string) =>
  snippet.split(MATCH_START).join('**').split(MATCH_END).join('**');

/** A snippet across lines on one, so it stays under its item. */
const oneLine = (snippet: string) => snippet.replace(/\s+/g, ' ');

/**
 * Conversation tools for agents and the assistant: find past conversations
 * with the assistant by words in their titles, questions and answers, in a
 * project or all of them, and move one into another project.
 */
export function registerConversationTools(
  server: McpServer,
  {
    search,
    moves,
    projects,
  }: {
    search: ConversationFinder;
    moves?: ConversationMover | undefined;
    projects?: ProjectStore | undefined;
  },
): void {
  const named = (id: string | null) =>
    id === null ? undefined : projects?.list().find((p) => p.id === id);
  server.registerTool(
    'find_conversations',
    {
      title: 'Find conversations',
      description:
        'Find past conversations with the Ariadne assistant by words in their titles, questions and answers, title matches first, then the most recently active. Returns each one as a [Title](ariadne:conversation/<id>) link, which a page can hold, with the project it belongs to, when it was last active and the line where the words matched in **bold**. Leave out query to list the latest. Give a project to keep to its conversations, and after and before to keep to conversations last active in those days.',
      inputSchema: {
        query: z.string().trim().max(200).optional(),
        limit: z.number().int().min(1).max(MAX_FOUND).optional(),
        project: ProjectRef.optional(),
        ...DaySpanInput,
      },
      annotations: { readOnlyHint: true },
    },
    ({ query, limit, project: ref, after, before }) => {
      let project: Project | undefined;
      try {
        project = ref === undefined ? undefined : findProject(projects, ref);
      } catch (error) {
        if (forCaller(error)) return text(error.message, true);
        throw error;
      }
      const hits = search.search({
        query: query ?? '',
        limit: limit ?? 10,
        ...(project ? { projectId: project.id } : {}),
        ...daySpan({ after, before }),
      });
      if (hits.length === 0) {
        const where = project ? ` in ${projectName(project)}` : '';
        const when = after || before ? ' in those days' : '';
        return text(
          query
            ? `No conversations${where}${when} match “${query}”.`
            : `No conversations${where}${when || (where ? '' : ' yet')}.`,
        );
      }
      return text(
        hits
          .map(
            (hit) =>
              `- ${conversationLinkMarkdown(hit.id, hit.title)}${inProject(named(hit.projectId))} · active ${hit.updatedAt}${
                hit.snippet ? `\n  ${oneLine(bold(hit.snippet))}` : ''
              }`,
          )
          .join('\n'),
      );
    },
  );
  if (moves) registerMoveTool(server, moves, projects);
}

/** ` · in 🎮 Name` for a conversation in a project, nothing for none. */
const inProject = (project: Project | undefined) =>
  project ? ` · in ${projectName(project)}` : '';

/** `move_conversation`: the app's Move to project, for agents and the assistant. */
function registerMoveTool(
  server: McpServer,
  moves: ConversationMover,
  projects: ProjectStore | undefined,
): void {
  server.registerTool(
    'move_conversation',
    {
      title: 'Move conversation to project',
      description:
        'Move a conversation with the Ariadne assistant into a project, or out of every project with project set to null. Its later replies sign in as that project’s identity and are told about the project; what was said stays. Find the conversation’s id with find_conversations. Move one only when the user asks.',
      inputSchema: {
        conversation_id: z.uuid(),
        project: ProjectRef.nullable(),
      },
      annotations: { idempotentHint: true },
    },
    ({ conversation_id, project: ref }) => {
      try {
        const project = ref === null ? undefined : findProject(projects, ref);
        const moved = moves.move(conversation_id, project?.id ?? null);
        return text(
          project
            ? `Moved ${conversationLinkMarkdown(moved.id, moved.title)} into ${projectName(project)}.`
            : `Moved ${conversationLinkMarkdown(moved.id, moved.title)} out of every project.`,
        );
      } catch (error) {
        if (forCaller(error)) return text(error.message, true);
        throw error;
      }
    },
  );
}
