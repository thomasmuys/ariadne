import type { MailStatus, MailSummary } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { subjectLine } from './sender.ts';
import { latestAnswer } from '../latest-answer.ts';

/** A message pages can link to: one with a Message-ID. */
export type LinkableMessage = MailSummary & { messageId: string };

export interface MailLinksOptions {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** Opens the Mail view, on a message by its id in the inbox when given. */
  open(id?: number): void;
  /** Draws mail chips again, after subjects changed. */
  redraw(): void;
  onError(error: unknown): void;
}

export interface MailLinks {
  /**
   * The messages pages can link to, newest first and one per Message-ID,
   * for the `[[` menu.
   */
  list(): readonly LinkableMessage[];
  /** Fetches the inbox, at start and after a reconnect. */
  load(): Promise<void>;
  /** What the editor's mail chips need. */
  readonly chipOptions: {
    mailSubject(messageId: string): string | undefined;
    openMail(messageId: string): void;
    mailReady(): boolean;
  };
}

/** What chips can say about the inbox, from one status and list answer. */
export interface MailLinkState {
  /** The newest message with each Message-ID. */
  byMessageId: Map<string, LinkableMessage>;
  /**
   * Whether a message missing from the list is really gone. Not while the
   * host waits for the password, nor during the account's first check: the
   * message may still come. Later checks keep the list they had, so chips
   * don't flicker every few minutes.
   */
  ready: boolean;
}

export function mailLinkState(
  { state, syncedAt }: Pick<MailStatus, 'state' | 'syncedAt'>,
  list: readonly MailSummary[],
): MailLinkState {
  const byMessageId = new Map<string, LinkableMessage>();
  for (const message of list) {
    if (message.messageId !== null && !byMessageId.has(message.messageId))
      byMessageId.set(message.messageId, {
        ...message,
        messageId: message.messageId,
      });
  }
  return {
    byMessageId,
    ready: state !== 'locked' && !(state === 'syncing' && syncedAt === null),
  };
}

/** What the chips show, to skip redraws that would change nothing. */
function shownBy({ ready, byMessageId }: MailLinkState): string {
  return JSON.stringify([
    ready,
    [...byMessageId].map(([id, message]) => [id, message.subject]),
  ]);
}

/**
 * The mail messages pages link to: their subjects for chips and the `[[`
 * menu, kept current from the host's `mail.changed` events. The Mail view
 * keeps its own list, which it loads only while it shows.
 */
export function createMailLinks({
  api,
  open,
  redraw,
  onError,
}: MailLinksOptions): MailLinks {
  let current: MailLinkState | undefined;
  const loads = latestAnswer();

  /** Fetches the list, and the status too unless an event just brought it. */
  async function load(pushed?: MailStatus): Promise<void> {
    const asked = loads.ask();
    const [status, list] = await Promise.all([
      pushed ?? api.call('mail.status'),
      api.call('mail.list'),
    ]);
    if (asked.stale()) return;
    const next = mailLinkState(status, list);
    const changed = !current || shownBy(current) !== shownBy(next);
    current = next;
    if (changed) redraw();
  }

  api.onHostEvent((event) => {
    if (event.event === 'mail.changed') load(event.data.status).catch(onError);
  });

  return {
    list: () => [...(current?.byMessageId.values() ?? [])],
    load: () => load(),
    chipOptions: {
      mailSubject: (messageId) => {
        const message = current?.byMessageId.get(messageId);
        return message && subjectLine(message.subject);
      },
      openMail: (messageId) => {
        const message = current?.byMessageId.get(messageId);
        if (message) open(message.id);
        // Still loading or locked: Mail shows why, instead of nothing.
        else if (!current?.ready) open();
      },
      mailReady: () => current?.ready ?? false,
    },
  };
}
