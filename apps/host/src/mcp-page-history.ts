import { PageId, PageVersionId } from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { writeFrontMatter } from './databases/front-matter.ts';
import { text } from './mcp-answer.ts';
import type { PageActions } from './mcp-page-create.ts';

export function registerPageHistory(
  server: McpServer,
  {
    pages,
    databases,
    comments,
    guard,
    refuseUserOnly,
    markdown,
    origin,
  }: PageActions,
) {
  server.registerTool(
    'read_page',
    {
      title: 'Read page',
      description:
        'Read a page as Markdown, with its title as a heading. Links to other pages read as [Title](ariadne:page/<id>), links to chat conversations as [Title](ariadne:conversation/<id>), links to mail messages as [Subject](ariadne:mail/<Message-ID>) and task chips as [T-12 Title](ariadne:task/<id>). Tables are GitHub tables, equations are TeX between $$ lines (a block) or $…$ (inside a line), diagrams are ```mermaid code blocks, callouts are GitHub alerts (> [!WARNING]), toggles are <details> with a <summary>, and blocks side by side read in order between <!-- columns -->, <!-- column --> before each column (<!-- column 40% --> once the user set its width) and <!-- /columns -->. A live task list reads as [Task list](ariadne:tasks?<filter>), with its label by name (label=Bug). A file in the page (a PDF, audio, video or any other file) reads as [name](ariadne-file://files/<id>) alone in its paragraph. A database row starts with its properties as front matter: Name: value lines between --- lines.',
      inputSchema: { id: PageId },
      annotations: { readOnlyHint: true },
    },
    guard(({ id }: { id: string }) => {
      const body = markdown(pages.load(id));
      const row = databases?.rows.row(id);
      const front = row ? writeFrontMatter(row) : '';
      const title = pages.list().find((page) => page.id === id)?.title;
      const open =
        comments?.list(id).filter((thread) => !thread.resolvedAt).length ?? 0;
      const note =
        open > 0
          ? `\n\n---\n${open === 1 ? 'One open comment thread is' : `${open} open comment threads are`} on this page; read them with list_comments.`
          : '';
      return text(`${front}# ${title || 'Untitled'}\n\n${body}${note}`);
    }),
  );

  server.registerTool(
    'page_history',
    {
      title: 'Page history',
      description:
        'List saved versions of a page newest first, with their ids, times and authors. Give version_id to read that version as Markdown, including saved row properties.',
      inputSchema: { id: PageId, version_id: PageVersionId.optional() },
      annotations: { readOnlyHint: true },
    },
    guard(
      ({ id, version_id }: { id: string; version_id?: number | undefined }) => {
        if (version_id !== undefined) {
          const body = markdown(pages.version(id, version_id));
          const version = databases?.rowVersion(id, version_id);
          const row = version && databases?.rows.row(id);
          const front = row
            ? writeFrontMatter({
                ...row,
                properties: version.properties,
                values: version.values,
              })
            : '';
          return text(
            `${front}# Version ${version_id} of page ${id}\n\n${body}`,
          );
        }
        const versions = pages.history(id);
        if (!versions.length) return text('No saved versions yet.');
        return text(
          versions
            .map(
              (v) =>
                `- Version ${v.id} · ${v.createdAt} · ${v.author}${v.restoredFrom ? ' · restored from ' + v.restoredFrom : ''}`,
            )
            .join('\n'),
        );
      },
    ),
  );

  server.registerTool(
    'restore_page_version',
    {
      title: 'Restore page version',
      description:
        'Restore the text and saved row properties from a version listed by page_history. Saves the current content first. Only restore when the user asks.',
      inputSchema: { id: PageId, version_id: PageVersionId },
      annotations: { destructiveHint: true, idempotentHint: false },
    },
    guard(({ id, version_id }: { id: string; version_id: number }) => {
      refuseUserOnly(id);
      pages.restore(id, version_id, origin);
      const title = pages.list().find((page) => page.id === id)?.title;
      const length = markdown(pages.load(id)).length;
      return text(
        `Restored version ${version_id} of “${title || 'Untitled'}” (id: ${id}); it now has ${length} characters of text. The previous content is in page_history.`,
      );
    }),
  );
}
