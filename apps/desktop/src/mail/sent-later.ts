import type { HostEvent } from '@ariadne/contracts';
import type { HostClient } from '../host-client.ts';
import type { NoticeText, Notifier } from '../notices/shown.ts';
import { OPEN_MAIL_LIST_CHANNEL } from './channels.ts';

type SentLater = Extract<HostEvent, { event: 'mail.sentLater' }>['data'];

/** Longest subject a notification names; the system cuts it shorter anyway. */
const MAX_SUBJECT_CHARS = 80;

/** A time as the user's locale writes it, with the day when not today. */
function timeText(iso: string, now: Date): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
  return at.toDateString() === now.toDateString()
    ? time
    : `${at.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`;
}

/**
 * The notification for scheduled mail that went out late (Ariadne was not
 * running at its time) or failed; none for mail that went on time.
 */
export function sentLaterNotice(
  sent: SentLater,
  now = new Date(),
): NoticeText | undefined {
  const clean = sent.subject.replace(/\s+/g, ' ').trim() || '(no subject)';
  const subject =
    clean.length > MAX_SUBJECT_CHARS
      ? `${clean.slice(0, MAX_SUBJECT_CHARS - 1)}…`
      : clean;
  const when = timeText(sent.sendAt, now);
  if (sent.error !== undefined)
    return {
      title: 'Scheduled mail not sent',
      body: `“${subject}” to ${sent.to} could not go out: ${sent.error} ${sent.retrying ? 'Ariadne tries again in a few minutes.' : 'Open Scheduled in Mail to send it.'}`,
    };
  if (!sent.late) return undefined;
  return {
    title: 'Scheduled mail sent late',
    body: `“${subject}” to ${sent.to} was due at ${when}, while Ariadne was closed. It went out now.`,
  };
}

/**
 * Says so with a desktop notification when scheduled mail went out late
 * or failed, under the same setting as agent runs. A click opens Mail on
 * Scheduled for a failure, else on the inbox.
 */
export function setUpSentLaterNotices({
  client,
  notifier,
}: {
  client: Pick<HostClient, 'onEvent'>;
  notifier: Notifier;
}): void {
  let shown = 0;
  client.onEvent((event) => {
    if (event.event !== 'mail.sentLater') return;
    const text = sentLaterNotice(event.data);
    if (!text) return;
    shown += 1;
    notifier.notify(`mail-later:${shown}`, text, {
      channel: OPEN_MAIL_LIST_CHANNEL,
      id: event.data.error === undefined ? 'inbox' : 'scheduled',
    });
  });
}
