import { daySpan, MATCH_END, MATCH_START } from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { DaySpanInput } from '../search-scope.ts';
import { conversationLinkMarkdown } from '../markdown/chips.ts';
import type { ConversationSearch } from './search.ts';

/** What the conversation tools search with: the host's word index. */
export type ConversationFinder = Pick<ConversationSearch, 'search'>;

/** Most conversations one `find_conversations` lists. */
const MAX_FOUND = 50;

const text = (value: string) => ({
  content: [{ type: 'text' as const, text: value }],
});

/** A snippet's matches in **bold**, as the other search tools show them. */
const bold = (snippet: string) =>
  snippet.split(MATCH_START).join('**').split(MATCH_END).join('**');

/** A snippet across lines on one, so it stays under its item. */
const oneLine = (snippet: string) => snippet.replace(/\s+/g, ' ');

/**
 * Conversation tools for agents and the assistant: find past conversations
 * with the assistant by words in their titles, questions and answers.
 */
export function registerConversationTools(
  server: McpServer,
  search: ConversationFinder,
): void {
  server.registerTool(
    'find_conversations',
    {
      title: 'Find conversations',
      description:
        'Find past conversations with the Ariadne assistant by words in their titles, questions and answers, title matches first, then the most recently active. Returns each one as a [Title](ariadne:conversation/<id>) link, which a page can hold, with when it was last active and the line where the words matched in **bold**. Leave out query to list the latest. Give after and before to keep to conversations last active in those days.',
      inputSchema: {
        query: z.string().trim().max(200).optional(),
        limit: z.number().int().min(1).max(MAX_FOUND).optional(),
        ...DaySpanInput,
      },
      annotations: { readOnlyHint: true },
    },
    ({ query, limit, after, before }) => {
      const hits = search.search({
        query: query ?? '',
        limit: limit ?? 10,
        ...daySpan({ after, before }),
      });
      if (hits.length === 0) {
        const when = after || before ? ' in those days' : '';
        return text(
          query
            ? `No conversations${when} match “${query}”.`
            : `No conversations${when || ' yet'}.`,
        );
      }
      return text(
        hits
          .map(
            (hit) =>
              `- ${conversationLinkMarkdown(hit.id, hit.title)} · active ${hit.updatedAt}${
                hit.snippet ? `\n  ${oneLine(bold(hit.snippet))}` : ''
              }`,
          )
          .join('\n'),
      );
    },
  );
}
