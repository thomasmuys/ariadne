import { z } from 'zod';
import { MAX_CLIP_MARKDOWN, MAX_CLIP_TITLE } from './clips.ts';
import { FileId } from './files.ts';
import { WebUrl } from './links.ts';
import { PageId, PageTitle } from './pages.ts';
import { ProjectId } from './projects.ts';

/** Title of the page quick capture adds notes to. */
export const INBOX_TITLE = 'Inbox';

/** Longest note one capture adds. */
export const MAX_CAPTURE_TEXT = 10_000;

/** A whole selection saved as plain text. Even escaped JSON must fit the 8 MiB host message. */
export const MAX_CAPTURE_SELECTION = 1_000_000;

/** Most pictures one note can carry. */
export const MAX_CAPTURE_PICTURES = 10;

/** Most lines of a note that become link cards; later links stay text. */
export const MAX_CAPTURE_LINK_CARDS = 5;

/**
 * Where a captured note goes: the Inbox, a page (a database gets it as a
 * new row), a project's own Inbox, or a new page for a whole selection.
 */
export const CaptureTarget = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('inbox') }),
  z.object({
    kind: z.literal('newPage'),
    selection: z.string().min(1).max(MAX_CAPTURE_SELECTION),
  }),
  z.object({ kind: z.literal('page'), pageId: PageId }),
  z.object({ kind: z.literal('project'), projectId: ProjectId }),
]);
export type CaptureTarget = z.infer<typeof CaptureTarget>;

/**
 * The web page in front when the note was captured: its address and
 * title, and the text selected in it as untrusted Markdown.
 */
export const CapturedWebPage = z.object({
  url: WebUrl,
  title: z.string().max(MAX_CLIP_TITLE),
  selection: z.string().max(MAX_CLIP_MARKDOWN).default(''),
});
export type CapturedWebPage = z.infer<typeof CapturedWebPage>;

const CaptureNote = z
  .object({
    text: z.string().trim().max(MAX_CAPTURE_TEXT).default(''),
    target: CaptureTarget.default({ kind: 'inbox' }),
    pictures: z.array(FileId).max(MAX_CAPTURE_PICTURES).default([]),
    webPage: CapturedWebPage.optional(),
  })
  .refine(
    (note) => note.text || note.pictures.length > 0 || note.webPage,
    'There is nothing to add.',
  )
  .refine(
    (note) => note.target.kind !== 'newPage' || note.webPage?.selection === '',
    'A new selection page needs its source instead of a clip.',
  );

export const CaptureMethods = {
  /**
   * Adds a note to the end of its target, one paragraph per line: a line
   * that is only a web address becomes a link card, then the pictures,
   * then the web page as a link card and its selected text. The Inbox is
   * the first top-level page titled "Inbox" of the workspace, or of the
   * project, made first if there is none. A database gets a new row
   * titled with the note's first line instead. A new page keeps the whole
   * selection as plain text under the source card.
   */
  'capture.note': {
    params: CaptureNote,
    result: z.object({
      /** The page the note went to: the target, its Inbox, or the new row. */
      pageId: PageId,
      title: PageTitle,
      /** The page was made for this note (a new Inbox or row). */
      created: z.boolean(),
    }),
  },
} as const;
