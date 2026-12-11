import { z } from 'zod';
import {
  MAX_MAIL_FIELD_CHARS,
  MailConversationSummary,
  MailMessageId,
  MailNew,
  MailReplySend,
  MailReplyText,
} from './mail.ts';
import { MailDraftId } from './mail-drafts.ts';
import { NoParams } from './no-params.ts';

/*
 * Mail for later: snoozing a conversation until a time, when it comes back
 * to the top of the inbox unread, and new mail or replies scheduled to go
 * out at a time. Both are kept in Ariadne's workspace, not on the mail
 * server: other mail apps still show snoozed mail in the inbox, and
 * scheduled mail goes out only while Ariadne runs (at its next start when
 * it was closed at the time).
 */

/** Furthest ahead mail can be snoozed or scheduled, in days. */
export const MAX_MAIL_LATER_DAYS = 366;

/** A time later on: when snoozed mail comes back, or scheduled mail goes out. */
export const MailLaterAt = z.iso.datetime();

export const MailScheduledId = z.uuid();
export type MailScheduledId = z.infer<typeof MailScheduledId>;

/** What a scheduled mail is: new mail, or an answer to a message. */
export const MailScheduledKind = z.enum([
  'new',
  'reply',
  'replyAll',
  'forward',
]);
export type MailScheduledKind = z.infer<typeof MailScheduledKind>;

/**
 * Where a scheduled mail stands: waiting for its time, going out now, or
 * failed (with why, and whether Ariadne tries again by itself).
 */
export const MailScheduledState = z.enum(['waiting', 'sending', 'failed']);
export type MailScheduledState = z.infer<typeof MailScheduledState>;

/** Most mail the workspace keeps scheduled. */
export const MAX_MAIL_SCHEDULED = 200;

/** A mail written now to go out later, as the Scheduled list shows it. */
export const MailScheduled = z.object({
  id: MailScheduledId,
  kind: MailScheduledKind,
  /** The message a reply or forward answers; null for new mail. */
  answers: MailMessageId.nullable(),
  to: z.array(z.string()),
  cc: z.array(z.string()),
  bcc: z.array(z.string()),
  /** The subject it goes out with (`Re:` or `Fwd:` for answers). */
  subject: z.string().max(MAX_MAIL_FIELD_CHARS + 10),
  /** The user's own words, without the quoted message. */
  text: MailReplyText,
  sendAt: MailLaterAt,
  state: MailScheduledState,
  /** Why the last try failed, in words for the user; null if none did. */
  error: z.string().nullable(),
  /** After a failure: Ariadne tries again by itself at its next check. */
  retrying: z.boolean(),
});
export type MailScheduled = z.infer<typeof MailScheduled>;

/** Where a scheduled mail went back to when it was taken off the schedule. */
export const MailUnscheduled = z.union([
  z.object({ kind: z.literal('reply'), id: MailMessageId }),
  z.object({ kind: z.literal('new'), id: MailDraftId }),
]);
export type MailUnscheduled = z.infer<typeof MailUnscheduled>;

export const MailLaterMethods = {
  /**
   * Snoozes the inbox conversation a message is in until `until`: it
   * leaves the inbox and comes back at the top, unread, at that time, or
   * as soon as a new message comes in it.
   */
  'mail.snooze': {
    params: z.object({ id: MailMessageId, until: MailLaterAt }),
    result: z.object({ until: MailLaterAt }),
  },
  /** Puts a snoozed conversation back in the inbox now, as it was. */
  'mail.unsnooze': {
    params: z.object({ id: MailMessageId }),
    result: z.null(),
  },
  /** The snoozed conversations, the one coming back first first. */
  'mail.snoozed': {
    params: NoParams,
    result: z.array(MailConversationSummary),
  },
  /** The scheduled mail, the one going out first first. */
  'mail.scheduled': {
    params: NoParams,
    result: z.array(MailScheduled),
  },
  /**
   * Schedules a reply or forward to go out at `sendAt`; the reply box's
   * draft goes into the schedule. Only the user's press calls it.
   */
  'mail.scheduleReply': {
    params: z.object({ mail: MailReplySend, sendAt: MailLaterAt }),
    result: MailScheduled,
  },
  /**
   * Schedules a new mail to go out at `sendAt`; its kept draft goes into
   * the schedule. Only the user's press calls it.
   */
  'mail.scheduleNew': {
    params: z.object({ mail: MailNew, sendAt: MailLaterAt }),
    result: MailScheduled,
  },
  /** Sends a scheduled mail now, by the user's press of Send now. */
  'mail.sendScheduled': {
    params: z.object({ id: MailScheduledId }),
    result: z.object({ sentAt: z.iso.datetime() }),
  },
  /**
   * Takes a mail off the schedule and keeps it as a draft again: a reply
   * on its message, else a new-mail draft. Says where it went.
   */
  'mail.unschedule': {
    params: z.object({ id: MailScheduledId }),
    result: MailUnscheduled,
  },
} as const;

/** Sent to every client. */
export const MailLaterEvents = [
  /**
   * A scheduled mail went out or failed on its own. `late` says Ariadne
   * was not running at its time, so it went at the next start instead.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('mail.sentLater'),
    data: z.object({
      subject: z.string(),
      to: z.string(),
      sendAt: MailLaterAt,
      late: z.boolean(),
      /** Why it failed; absent when it went out. */
      error: z.string().optional(),
      /** After a failure: Ariadne tries again by itself. */
      retrying: z.boolean().optional(),
    }),
  }),
] as const;
