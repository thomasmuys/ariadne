import type { MailState, MailSummary } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { subjectLine } from './sender.ts';

/** A message pages can link to: one with a Message-ID. */
export type LinkableMessage = MailSummary & { messageId: string };

export interface MailLinksOptions {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** Opens a message, by its id in the inbox, in the Mail view. */
  open(id: number): void;
  /** Draws mail chips again, after subjects changed. */
  redraw(): void;
  onError(error: unknown): void;
}

export interface MailLinks {
  /** The messages pages can link to, newest first, for the `[[` menu. */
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
  messages: LinkableMessage[];
  /** The newest message with each Message-ID. */
  byMessageId: Map<string, LinkableMessage>;
  /**
   * Whether a message missing from the list is really gone. Not while the
   * host waits for the password or checks the mail: it may still come.
   */
  ready: boolean;
}

export function mailLinkState(
  state: MailState,
  list: readonly MailSummary[],
): MailLinkState {
  const messages = list.filter(
    (message): message is LinkableMessage => message.messageId !== null,
  );
  const byMessageId = new Map<string, LinkableMessage>();
  for (const message of messages) {
    if (!byMessageId.has(message.messageId))
      byMessageId.set(message.messageId, message);
  }
  return {
    messages,
    byMessageId,
    ready: state !== 'locked' && state !== 'syncing',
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
  let sequence = 0;

  async function load(): Promise<void> {
    const at = ++sequence;
    const [status, list] = await Promise.all([
      api.call('mail.status'),
      api.call('mail.list'),
    ]);
    if (at !== sequence) return;
    const next = mailLinkState(status.state, list);
    const changed = !current || shownBy(current) !== shownBy(next);
    current = next;
    if (changed) redraw();
  }

  api.onHostEvent((event) => {
    if (event.event === 'mail.changed') load().catch(onError);
  });

  return {
    list: () => current?.messages ?? [],
    load,
    chipOptions: {
      mailSubject: (messageId) => {
        const message = current?.byMessageId.get(messageId);
        return message && subjectLine(message.subject);
      },
      openMail: (messageId) => {
        const message = current?.byMessageId.get(messageId);
        if (message) open(message.id);
      },
      mailReady: () => current?.ready ?? false,
    },
  };
}
