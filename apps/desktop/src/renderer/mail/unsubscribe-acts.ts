import type {
  MailAddress,
  MailConversationSummary,
  MailUnsubscribeOffer,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { errorText } from '../error-text.ts';
import { plural } from '../plural.ts';
import { takeOut, type MessageActsOptions } from './message-moves.ts';
import { senderName } from './sender.ts';

/** Most of a sender's conversations one Archive takes along. */
export const MAX_ARCHIVED_AT_ONCE = 200;

export interface UnsubscribeActsOptions extends Omit<
  MessageActsOptions,
  'api' | 'unsubscribe'
> {
  api: Pick<AriadneBridge, 'call' | 'openWebLink'>;
}

/** The inbox conversations `from` sent, newest first, at most `MAX_ARCHIVED_AT_ONCE`. */
export function sentBy(
  inbox: readonly MailConversationSummary[],
  from: MailAddress,
): number[] {
  const address = from.address.toLowerCase();
  return inbox
    .filter(
      (conversation) => conversation.from.address.toLowerCase() === address,
    )
    .slice(0, MAX_ARCHIVED_AT_ONCE)
    .map((conversation) => conversation.id);
}

/** A web page's site, as the bar names it. */
const siteOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/**
 * Archive them: archives a sender's conversations, taking them out of the
 * list at once, and offers Undo, which puts them all back.
 */
function senderArchive(
  options: UnsubscribeActsOptions,
): (ids: readonly number[], name: string) => Promise<void> {
  const { api, state } = options;
  const bar = () => options.layout().undo;
  const shows = () => state.visible;

  /** Puts archived conversations back, newest first as they were. */
  async function putBack(ids: readonly number[], name: string): Promise<void> {
    bar().show(`Putting ${name}’s mail back…`);
    let back = 0;
    for (const id of ids) {
      try {
        await api.call('mail.undoMove', { id });
        back += 1;
      } catch (error) {
        console.warn('[mail] could not put a conversation back', error);
      }
    }
    await options.loadList().catch(options.onError);
    if (!shows()) return;
    const left = ids.length - back;
    bar().show(
      left === 0
        ? `Put ${plural(back, 'conversation')} back in the inbox.`
        : `Put ${back} of ${ids.length} back; the mail server kept the rest in the archive.`,
    );
  }

  /** Archives `ids`, taking them out of the list at once, and offers Undo. */
  async function archive(ids: readonly number[], name: string): Promise<void> {
    // Close the open one first, or each take-out opens the next to go.
    if (state.openId !== undefined && ids.includes(state.openId)) {
      state.openId = undefined;
      options.layout().reader.show({ kind: 'none' });
    }
    for (const id of ids) takeOut(options, id);
    bar().show(`Archiving ${plural(ids.length, 'conversation')} from ${name}…`);
    const moved: number[] = [];
    for (const id of ids) {
      try {
        const done = await api.call('mail.move', { id, to: 'archive' });
        if (done.undoable) moved.push(id);
      } catch (error) {
        console.warn('[mail] could not archive a conversation', error);
      } finally {
        state.leaving.delete(id);
      }
    }
    await options.loadList().catch(options.onError);
    if (!shows()) return;
    const failed = ids.length - moved.length;
    const words = `Archived ${plural(moved.length, 'conversation')} from ${name}.${failed > 0 ? ` ${failed} stayed in the inbox.` : ''}`;
    bar().show(
      words,
      moved.length > 0 ? () => void putBack(moved, name) : undefined,
    );
  }

  return archive;
}

/**
 * Unsubscribe, as the reader's button, its key (Ctrl+U) and the palette
 * do it: by the one-click request or the mail the list's header names,
 * which the host sends at once, or, when the list only takes its web page,
 * by opening that page in Ariadne's browser once the user presses Open
 * site. A key or command asks first in the bar, with the keyboard on its
 * button. Once done, the bar offers to archive the sender's conversations
 * in the inbox, with Undo. Resolves true once unsubscribed; a second
 * press while one runs does nothing.
 */
export function createUnsubscribe(
  options: UnsubscribeActsOptions,
): MessageActsOptions['unsubscribe'] {
  const { api, state } = options;
  const bar = () => options.layout().undo;
  // A call, not the field: the view can hide during any await.
  const shows = () => state.visible;
  const running = new Set<number>();
  const archive = senderArchive(options);

  /** Says it is done, with an offer to archive what the sender left in the inbox. */
  async function offerArchive(from: MailAddress, via: string): Promise<void> {
    const name = senderName({ from });
    const inbox = await api.call('mail.list', {});
    if (!shows()) return;
    const theirs = sentBy(inbox, from);
    const done = `Unsubscribed from ${name} ${via}.`;
    if (theirs.length === 0) {
      bar().show(done);
      return;
    }
    bar().show(
      `${done} Archive their ${plural(theirs.length, 'conversation')} in the inbox?`,
      () => void archive(theirs, name),
      'Archive them',
    );
  }

  /**
   * Sends what the offer names, then offers to archive, with the keyboard
   * on the offer when `keys` (the user answered the bar).
   */
  async function send(
    offer: MailUnsubscribeOffer,
    keys = false,
  ): Promise<boolean> {
    bar().show(`Unsubscribing from ${senderName(offer)}…`);
    const done = await api.call('mail.unsubscribe', { id: offer.messageId });
    options.layout().reader.unsubscribed(done);
    if (done.via === 'already') {
      if (shows())
        bar().show(`You already unsubscribed from ${senderName(done)}.`);
      return true;
    }
    if (shows())
      await offerArchive(
        done.from,
        done.via === 'mail' ? 'by mail' : 'on their site',
      );
    if (keys && shows()) bar().focusAction();
    return true;
  }

  async function unsubscribe(id: number, ask: boolean): Promise<boolean> {
    const offer = await api.call('mail.unsubscribeOptions', { id });
    if (!shows()) return false;
    if (!offer) {
      bar().show('This mail has no unsubscribe link.');
      return false;
    }
    const name = senderName(offer);
    if (offer.unsubscribedAt) {
      options.layout().reader.unsubscribed({
        key: offer.key,
        unsubscribedAt: offer.unsubscribedAt,
      });
      bar().show(`You already unsubscribed from ${name}.`);
      return true;
    }
    if (offer.via === 'web') {
      bar().show(
        `${name} only takes unsubscribes on their web page, ${siteOf(offer.target)}.`,
        () => void api.openWebLink(offer.target).catch(options.onError),
        'Open site',
      );
      if (ask) bar().focusAction();
      return false;
    }
    if (!ask) return send(offer);
    // A key or command asks first: it can't be undone, and U is near.
    bar().show(
      `Unsubscribe from ${name} ${offer.via === 'mail' ? 'by sending their list a mail' : 'with one click on their site'}?`,
      () => void run(offer.messageId, () => send(offer, true)),
      'Unsubscribe',
    );
    bar().focusAction();
    return false;
  }

  /** Runs one unsubscribe for `id` at a time, saying what went wrong. */
  async function run(
    id: number,
    work: () => Promise<boolean>,
  ): Promise<boolean> {
    if (running.has(id)) return false;
    running.add(id);
    try {
      return await work();
    } catch (error) {
      if (shows()) bar().show(errorText(error));
      return false;
    } finally {
      running.delete(id);
    }
  }

  return (id, ask) => run(id, () => unsubscribe(id, ask === 'ask'));
}
