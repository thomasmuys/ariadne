import { z } from 'zod';
import {
  MAX_MAIL_FIELD_CHARS,
  MAX_MAIL_RECIPIENT_FIELD_CHARS,
  MailReplyText,
} from './mail.ts';
import { NoParams } from './no-params.ts';

/*
 * New mail kept as drafts: written by the user in the Mail view, or by an
 * agent or the assistant. A draft never goes out by itself: only the
 * user's press of Send in the Mail view sends it (`mail.sendNew`).
 */

export const MailDraftId = z.uuid();
export type MailDraftId = z.infer<typeof MailDraftId>;

/** Most new-mail drafts the workspace keeps. */
export const MAX_MAIL_DRAFTS = 200;

const Field = z.string().max(MAX_MAIL_RECIPIENT_FIELD_CHARS);

/** A new mail's fields as typed: addresses cut by commas, like the form. */
export const MailDraftFields = z.object({
  to: Field,
  cc: Field,
  bcc: Field,
  subject: z.string().max(MAX_MAIL_FIELD_CHARS),
  text: MailReplyText,
});
export type MailDraftFields = z.infer<typeof MailDraftFields>;

/** A kept new mail, not yet sent. */
export const MailDraft = MailDraftFields.extend({
  id: MailDraftId,
  /**
   * Who wrote it first: an agent's name, `Assistant`, or null for the
   * user. Shown so the user knows to read it before sending.
   */
  writtenBy: z.string().max(200).nullable(),
  updatedAt: z.iso.datetime(),
});
export type MailDraft = z.infer<typeof MailDraft>;

export const MailDraftMethods = {
  /** The kept new-mail drafts, newest first. */
  'mail.drafts': { params: NoParams, result: z.array(MailDraft) },
  /**
   * Keeps what the user typed in a new mail: a new draft without `id`,
   * else that draft's fields, kept again if it was thrown away meanwhile.
   * Sends nothing.
   */
  'mail.saveNewDraft': {
    params: MailDraftFields.extend({ id: MailDraftId.optional() }),
    result: MailDraft,
  },
  /** Throws a new-mail draft away; one already gone is no error. */
  'mail.deleteDraft': {
    params: z.object({ id: MailDraftId }),
    result: z.null(),
  },
} as const;
