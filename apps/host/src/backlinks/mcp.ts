import {
  BACKLINK_PAGE_STEP,
  PageId,
  type Passage,
  type PassageGroup,
} from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { AGENT_ORIGIN } from '../origins.ts';
import { PageError } from '../page-rows.ts';
import type { Backlinks } from './backlinks.ts';

const text = (value: string) => ({
  content: [{ type: 'text' as const, text: value }],
});
const failure = (message: string) => ({ ...text(message), isError: true });

/** A passage as one line of Markdown, the link or mention in bold. */
function passageLine(passage: Passage): string {
  const words = passage.parts
    .map((part) => (part.match ? `**${part.text}**` : part.text))
    .join('');
  return `${passage.cutBefore ? '…' : ''}${words}${passage.cutAfter ? '…' : ''}`;
}

/** Each page with its passages, numbered by `at` when `numbered`. */
function groupsText(groups: PassageGroup[], numbered: boolean): string {
  if (groups.length === 0) return 'None.';
  return groups
    .map((group) => {
      const lines = group.passages.map(
        (passage) =>
          `  - ${numbered ? `[${passage.at}] ` : ''}${passageLine(passage)}`,
      );
      return [
        `- ${group.title || 'Untitled'} (id: ${group.id})`,
        ...lines,
      ].join('\n');
    })
    .join('\n');
}

/** Turns a refusal the user would see into an answer for the agent. */
const guard =
  <A>(run: (args: A) => ReturnType<typeof text>) =>
  (args: A) => {
    try {
      return run(args);
    } catch (error) {
      if (error instanceof PageError) return failure(error.message);
      throw error;
    }
  };

/**
 * Tools for the passages behind a page's backlinks, its unlinked mentions,
 * and linking a mention, as the page's Linked from and Unlinked mentions
 * show them.
 */
export function registerBacklinkTools(
  server: McpServer,
  backlinks: Backlinks,
): void {
  server.registerTool(
    'page_mentions',
    {
      title: 'Page mentions',
      description:
        'List the passages of other pages that link to a page (Linked from), and the passages that name its title without linking to it (Unlinked mentions), each numbered so link_mention can turn it into a link.',
      inputSchema: { id: PageId },
      annotations: { readOnlyHint: true },
    },
    guard(({ id }: { id: string }) => {
      const linked = backlinks.list(id, BACKLINK_PAGE_STEP);
      const unlinked = backlinks.mentions(id);
      const linkedMore =
        linked.total > linked.pages.length
          ? `\n(${linked.total - linked.pages.length} more pages link here.)`
          : '';
      const unlinkedMore = unlinked.more ? '\n(More pages mention it.)' : '';
      return text(
        `Linked from:\n${groupsText(linked.pages, false)}${linkedMore}\n\nUnlinked mentions:\n${groupsText(unlinked.pages, true)}${unlinkedMore}`,
      );
    }),
  );

  server.registerTool(
    'link_mention',
    {
      title: 'Link mention',
      description:
        "Turn an unlinked mention of a page's title in another page into a link to the page. Give the page, the page that mentions it and the mention's number from page_mentions.",
      inputSchema: {
        id: PageId,
        source_id: PageId,
        at: z.number().int().min(0),
      },
    },
    guard(
      ({
        id,
        source_id,
        at,
      }: {
        id: string;
        source_id: string;
        at: number;
      }) => {
        backlinks.link(id, source_id, at, AGENT_ORIGIN);
        return text('Linked the mention.');
      },
    ),
  );
}
