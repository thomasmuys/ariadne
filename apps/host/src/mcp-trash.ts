import { PageId, TRASH_DAYS } from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { AGENT_ORIGIN } from './origins.ts';
import { PageError, type PageStore } from './pages.ts';

const text = (value: string, isError = false) => ({
  content: [{ type: 'text' as const, text: value }],
  ...(isError ? { isError } : {}),
});

/**
 * Lets agents move pages to the trash. Emptying it stays with the user: it
 * cannot be undone.
 */
export function registerTrashTools(server: McpServer, pages: PageStore): void {
  server.registerTool(
    'delete_page',
    {
      title: 'Delete page',
      description: `Move a page and every page inside it to the trash. The user can restore them from the trash in the app for ${TRASH_DAYS} days; after that they are deleted for good.`,
      inputSchema: { id: PageId },
      annotations: { destructiveHint: true, idempotentHint: false },
    },
    ({ id }: { id: string }) => {
      const title = pages.list().find((page) => page.id === id)?.title;
      try {
        const inside = pages.delete(id, AGENT_ORIGIN).length - 1;
        const also =
          inside === 0
            ? ''
            : ` and ${inside === 1 ? 'one page' : `${inside} pages`} inside it`;
        return text(`Moved “${title || 'Untitled'}”${also} to the trash.`);
      } catch (error) {
        // A missing page, or one already in the trash, is the agent's mistake.
        if (error instanceof PageError) return text(error.message, true);
        throw error;
      }
    },
  );
}
