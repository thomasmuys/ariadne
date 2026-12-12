import type { ConversationRef, MailDraft } from '@ariadne/contracts';
import type { MailAgent } from '../mail/agent.ts';
import type { NewChange } from './changes.ts';

/**
 * Looks before a mail tool's call; the function it returns is called once
 * the call answers, with whether it worked, and says what changed.
 */
export type MailWatcher = (
  stores: { mail?: MailAgent | undefined },
  args: unknown,
) => (worked: boolean) => NewChange | undefined;

const idOf = (args: unknown): number | undefined => {
  if (typeof args !== 'object' || args === null) return undefined;
  const id = (args as Record<string, unknown>)['id'];
  return typeof id === 'number' ? id : undefined;
};

const subjectOf = (subject: string) => subject || '(no subject)';

/** The conversation as the chat's change row names it. */
function conversationRef(
  mail: MailAgent,
  id: number,
): ConversationRef | undefined {
  const found = mail.conversationOf(id);
  return (
    found && {
      kind: 'mail',
      id: String(found.id),
      title: subjectOf(found.subject),
    }
  );
}

const moved =
  (summary: string): MailWatcher =>
  ({ mail }, args) => {
    const id = idOf(args);
    const ref = mail && id !== undefined && conversationRef(mail, id);
    return (worked) =>
      worked && ref
        ? { ref, summary, undo: { kind: 'mail-moved', id } }
        : undefined;
  };

const marked =
  (seen: boolean): MailWatcher =>
  ({ mail }, args) => {
    const id = idOf(args);
    if (!mail || id === undefined) return () => undefined;
    const ref = conversationRef(mail, id);
    const ids = mail.changedByMark(id, seen);
    return (worked) =>
      worked && ref && ids.length > 0
        ? {
            ref,
            summary: seen ? 'Marked read' : 'Marked unread',
            undo: { kind: seen ? 'mail-read' : 'mail-unread', ids },
          }
        : undefined;
  };

/** What the chat's mail tools change, with what takes it back. */
export const MAIL_WATCHERS: Record<string, MailWatcher | undefined> = {
  archive_mail: moved('Archived'),
  delete_mail: moved('Moved to the trash'),
  move_mail: moved('Moved to another folder'),
  mark_mail_read: marked(true),
  mark_mail_unread: marked(false),
  snooze_mail: ({ mail }, args) => {
    const id = idOf(args);
    if (!mail || id === undefined) return () => undefined;
    const ref = conversationRef(mail, id);
    const before = mail.snoozedUntil(id) ?? null;
    return (worked) =>
      worked && ref
        ? {
            ref,
            summary: 'Snoozed',
            undo: { kind: 'mail-snoozed', id, before },
          }
        : undefined;
  },
  draft_mail_reply: ({ mail }, args) => {
    const id = idOf(args);
    if (!mail || id === undefined) return () => undefined;
    const ref = conversationRef(mail, id);
    const before = mail.replyDraft(id);
    return (worked) => {
      const written = worked ? mail.replyDraft(id)?.draft : undefined;
      return ref && before && typeof written === 'string'
        ? {
            ref,
            summary: 'Wrote a reply draft to',
            undo: {
              kind: 'mail-reply-drafted',
              id: before.id,
              draft: before.draft,
              head: before.head,
              written,
            },
          }
        : undefined;
    };
  },
  draft_new_mail: ({ mail }, args) => {
    if (!mail) return () => undefined;
    const before = new Set(mail.drafts().map((draft) => draft.id));
    // The user's own drafts are saved as they type: find the chat's own.
    const text = (args as { text?: unknown } | undefined)?.text;
    const ours = (draft: MailDraft) =>
      !before.has(draft.id) &&
      draft.writtenBy === 'Assistant' &&
      draft.text === text;
    return (worked) => {
      const made = worked ? mail.drafts().find(ours) : undefined;
      return (
        made && {
          ref: {
            kind: 'mail-draft',
            id: made.id,
            title: subjectOf(made.subject),
          },
          summary: 'Drafted a new mail',
          undo: { kind: 'mail-draft-created', updatedAt: made.updatedAt },
        }
      );
    };
  },
};
