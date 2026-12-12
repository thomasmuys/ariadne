import { z } from 'zod';
import {
  MailAddress,
  MailListKey,
  MailMessageId,
  MailUnsubscribe,
} from './mail.ts';

/**
 * Unsubscribing from a mailing list in one step, by the List-Unsubscribe
 * header of the mail it sends (RFC 2369, and RFC 8058 for one click).
 */

/** How a conversation's mail offers to unsubscribe, and who sent it. */
export const MailUnsubscribeOffer = MailUnsubscribe.extend({
  /** The message whose header it is: the one asked about, else the newest that has one. */
  messageId: MailMessageId,
  from: MailAddress,
});
export type MailUnsubscribeOffer = z.infer<typeof MailUnsubscribeOffer>;

/** What Unsubscribe did: sent the request or found a previous success. */
export const MailUnsubscribed = z.object({
  via: z.enum(['one-click', 'mail', 'already']),
  key: MailListKey,
  unsubscribedAt: z.iso.datetime(),
  from: MailAddress,
});
export type MailUnsubscribed = z.infer<typeof MailUnsubscribed>;

export const MailUnsubscribeMethods = {
  /**
   * How message `id`, or when it names none the newest message of its
   * conversation that does, offers to unsubscribe; null when none does.
   */
  'mail.unsubscribeOptions': {
    params: z.object({ id: MailMessageId }),
    result: MailUnsubscribeOffer.nullable(),
  },
  /**
   * Unsubscribes by that offer: the one-click request when the header
   * offers one (falling back to the mail when it fails), else the mail,
   * sent from the account. An offer only a web page can take is refused:
   * the app opens that page itself, once the user says so.
   */
  'mail.unsubscribe': {
    params: z.object({ id: MailMessageId }),
    result: MailUnsubscribed,
  },
} as const;
