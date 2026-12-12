import type { MailUnsubscribeOffer } from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { MailAgent } from './agent.ts';
import { guard, MessageRef, person, UNTRUSTED_NOTE } from './mcp-parts.ts';

/** How an offer unsubscribes, in words. */
function offerText(offer: MailUnsubscribeOffer): string {
  if (offer.via === 'one-click')
    return `by a one-click request to ${new URL(offer.target).host}, which unsubscribe_mail sends`;
  if (offer.via === 'mail')
    return `by a mail to ${offer.target}, which unsubscribe_mail sends from the user’s account`;
  return `only on its web page (${offer.target}), which the user opens by pressing Unsubscribe in the Mail view; unsubscribe_mail can’t do it`;
}

/**
 * Unsubscribing from mailing lists, as the Mail view's Unsubscribe does:
 * by the one-click request or the mail the list's header names. A list
 * that only takes its web page is left to the user, who opens it from the
 * Mail view.
 */
export function registerUnsubscribeTools(
  server: McpServer,
  mail: MailAgent,
): void {
  server.registerTool(
    'list_mail_unsubscribe',
    {
      title: 'List mail unsubscribe options',
      description: `Say how a conversation's mail offers to unsubscribe from its mailing list (its List-Unsubscribe header): a one-click request, a mail, or only a web page. ${UNTRUSTED_NOTE}`,
      inputSchema: { id: MessageRef },
      annotations: { readOnlyHint: true },
    },
    guard(mail, async ({ id }: { id: number }) => {
      const offer = await mail.unsubscribeOptions(id);
      if (!offer)
        return 'Its mail names no way to unsubscribe: archive_mail or delete_mail can still clear it.';
      if (offer.unsubscribedAt)
        return `You already unsubscribed from ${person(offer.from)} on ${offer.unsubscribedAt.slice(0, 10)}.`;
      return `Mail from ${person(offer.from)} can be unsubscribed ${offerText(offer)}.`;
    }),
  );

  server.registerTool(
    'unsubscribe_mail',
    {
      title: 'Unsubscribe from mail',
      description:
        'Unsubscribe from the mailing list a conversation came from, like Unsubscribe in the Mail view: it sends the one-click request or the unsubscribe mail its header names, from the user’s account. It can’t be undone, so only do it when the user asked to stop that mail. A list that only takes its web page is not unsubscribed: tell the user to press Unsubscribe in the Mail view. The conversation stays in the inbox; archive_mail moves it.',
      inputSchema: { id: MessageRef },
      annotations: {
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    guard(mail, async ({ id }: { id: number }) => {
      const done = await mail.unsubscribe(id);
      if (done.via === 'already')
        return `You already unsubscribed from ${person(done.from)} on ${done.unsubscribedAt.slice(0, 10)}.`;
      const how =
        done.via === 'one-click'
          ? 'Sent the one-click unsubscribe request'
          : 'Sent the unsubscribe mail from the user’s account';
      return `${how}: ${person(done.from)} should stop sending this list. Their mail already here stays; archive_mail moves it.`;
    }),
  );
}
