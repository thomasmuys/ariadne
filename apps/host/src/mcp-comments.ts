import {
  CommentBody,
  CommentId,
  MAX_COMMENT_QUOTE,
  PageId,
} from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  CommentError,
  commentOnPassage,
  pagePassages,
  threadsText,
  type CommentStore,
} from './comments.ts';
import { AGENT_ORIGIN } from './origins.ts';
import { EditError } from './page-edit.ts';
import type { PageStore } from './pages.ts';

/** Most threads one listing shows. */
const MAX_LISTED = 100;

const text = (value: string) => ({
  content: [{ type: 'text' as const, text: value }],
});
const failure = (message: string) => ({ ...text(message), isError: true });

/** Comment tools for agents: read the user's notes, answer and resolve them. */
export function registerCommentTools(
  server: McpServer,
  comments: CommentStore,
  pages: PageStore,
): void {
  /** Titles by id, read once per call. */
  let titles: Map<string, string> | undefined;
  const titleOf = (id: string) => {
    titles ??= new Map(pages.list().map((page) => [page.id, page.title]));
    return titles.get(id);
  };
  const passages = (() => {
    const cache = new Map<string, Map<string, string>>();
    return (pageId: string) => {
      let found = cache.get(pageId);
      if (!found) {
        found = pagePassages(pages, pageId);
        cache.set(pageId, found);
      }
      return found;
    };
  })();
  const show = (threads: Parameters<typeof threadsText>[0]) =>
    threadsText(threads, passages, titleOf);

  const guard =
    <A>(run: (args: A) => ReturnType<typeof text>) =>
    (args: A) => {
      try {
        return run(args);
      } catch (error) {
        if (
          error instanceof EditError ||
          error instanceof CommentError ||
          (error instanceof Error &&
            (error as { code?: unknown }).code === 'bad_request')
        ) {
          return failure(error.message);
        }
        throw error;
      }
    };

  server.registerTool(
    'list_comments',
    {
      title: 'List comments',
      description:
        'List comment threads on passages of pages: the user leaves notes for agents this way. Without `page_id`, lists the threads on every page. Resolved threads are left out unless `include_resolved` is true. Each thread shows its id, page, the passage it is on and its comments, oldest first.',
      inputSchema: {
        page_id: PageId.optional(),
        include_resolved: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    guard(
      ({
        page_id,
        include_resolved = false,
      }: {
        page_id?: string | undefined;
        include_resolved?: boolean | undefined;
      }) => {
        if (page_id !== undefined && titleOf(page_id) === undefined) {
          return failure('Page not found');
        }
        const all = (
          page_id === undefined ? comments.all() : comments.list(page_id)
        ).filter((thread) => include_resolved || !thread.resolvedAt);
        if (all.length === 0) {
          return text(
            page_id === undefined
              ? `There are no ${include_resolved ? '' : 'open '}comments.`
              : 'This page has no open comments.',
          );
        }
        const shown = all.slice(0, MAX_LISTED);
        const more =
          all.length > shown.length
            ? `\n\n${all.length - shown.length} more threads not shown.`
            : '';
        return text(`${show(shown)}${more}`);
      },
    ),
  );

  server.registerTool(
    'add_comment',
    {
      title: 'Add comment',
      description:
        'Comment on a passage of a page; the user sees it highlighted with the comment beside it. `quote` must be copied exactly from the page, from within one paragraph, and appear only once. Returns the thread id.',
      inputSchema: {
        page_id: PageId,
        quote: z.string().min(1).max(MAX_COMMENT_QUOTE),
        body: CommentBody,
      },
    },
    guard(
      ({
        page_id,
        quote,
        body,
      }: {
        page_id: string;
        quote: string;
        body: string;
      }) => {
        const thread = commentOnPassage(
          pages,
          comments,
          page_id,
          quote,
          body,
          AGENT_ORIGIN,
        );
        return text(`Started thread ${thread.id}.`);
      },
    ),
  );

  server.registerTool(
    'reply_to_comment',
    {
      title: 'Reply to comment',
      description:
        'Answer in a comment thread, such as when the user asked something in a comment or you did what it asked. Replying reopens a resolved thread.',
      inputSchema: { thread_id: CommentId, body: CommentBody },
    },
    guard(({ thread_id, body }: { thread_id: string; body: string }) => {
      comments.reply(thread_id, body, AGENT_ORIGIN);
      return text('Replied.');
    }),
  );

  server.registerTool(
    'resolve_comment',
    {
      title: 'Resolve comment',
      description:
        'Mark a comment thread as resolved, or reopen it with `resolved: false`. Usually the user resolves threads; resolve one yourself only when they asked you to.',
      inputSchema: { thread_id: CommentId, resolved: z.boolean().optional() },
    },
    guard(
      ({
        thread_id,
        resolved,
      }: {
        thread_id: string;
        resolved?: boolean | undefined;
      }) => {
        const thread = comments.resolve(
          thread_id,
          resolved ?? true,
          AGENT_ORIGIN,
        );
        return text(thread.resolvedAt ? 'Resolved.' : 'Reopened.');
      },
    ),
  );
}
