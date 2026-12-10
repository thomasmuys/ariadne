import { z } from 'zod';
import { FILE_PART_BYTES, MAX_UPLOAD_BYTES, StoredFile } from './files.ts';
import { MailMessageId } from './mail.ts';
import { PageId } from './pages.ts';

/**
 * Largest attachment Ariadne fetches, in bytes: the same as a file a page
 * can hold, so whatever opens can also go in a page.
 */
export const MAX_MAIL_ATTACHMENT_BYTES = MAX_UPLOAD_BYTES;

/** Most attachments the reader lists for one message. */
export const MAX_MAIL_ATTACHMENTS = 100;

/** Whether an attachment this size can be opened, saved or added to a page. */
export function attachmentFits(size: number): boolean {
  return size > 0 && size <= MAX_MAIL_ATTACHMENT_BYTES;
}

/** One attachment: the message, and where it stands in the reader's list. */
export const MailAttachmentRef = z.object({
  id: MailMessageId,
  index: z
    .number()
    .int()
    .min(0)
    .max(MAX_MAIL_ATTACHMENTS - 1),
});
export type MailAttachmentRef = z.infer<typeof MailAttachmentRef>;

export const MailAttachmentMethods = {
  /**
   * Up to `length` bytes of an attachment from `offset`, base64-encoded,
   * with its name and whole size. The host fetches the message again only when
   * asked, and keeps the last one's attachments for a short while so the
   * next parts come from memory.
   */
  'mail.readAttachment': {
    params: MailAttachmentRef.extend({
      offset: z.number().int().min(0).max(MAX_MAIL_ATTACHMENT_BYTES),
      length: z.number().int().min(1).max(FILE_PART_BYTES),
    }),
    result: z.object({
      name: z.string(),
      size: z.number().int().positive(),
      data: z.string(),
    }),
  },
  /**
   * Stores an attachment like a file put in a page, and adds it to the end
   * of the page as a file block.
   */
  'mail.attachToPage': {
    params: MailAttachmentRef.extend({ pageId: PageId }),
    result: z.object({ pageId: PageId, file: StoredFile }),
  },
} as const;
