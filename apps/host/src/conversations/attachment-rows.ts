import {
  ConversationAttachment,
  type AttachedFileType,
} from '@ariadne/contracts';
import { and, asc, desc, eq, inArray, lt } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { conversationAttachments, conversationMessages } from '../db/schema.ts';

type Db = Pick<WorkspaceDb, 'select' | 'insert' | 'update'>;
type Row = typeof conversationAttachments.$inferSelect;

/** Stores what question `messageId` carried, in order. */
export function insertAttachments(
  db: Db,
  messageId: number,
  attachments: readonly ConversationAttachment[],
): void {
  if (attachments.length === 0) return;
  db.insert(conversationAttachments)
    .values(
      attachments.map((attachment) =>
        attachment.kind === 'file'
          ? {
              messageId,
              kind: 'file' as const,
              refId: attachment.id,
              name: attachment.name,
              type: attachment.type,
              size: attachment.size,
              leftOut: attachment.leftOut,
            }
          : {
              messageId,
              kind: attachment.kind,
              refId: attachment.id,
              name: attachment.title,
            },
      ),
    )
    .run();
}

/** A stored row as clients see it; one a newer build wrote that does not parse is left out. */
function attachmentOf(row: Row): ConversationAttachment | undefined {
  const found = ConversationAttachment.safeParse(
    row.kind === 'file'
      ? {
          kind: 'file',
          id: row.refId,
          name: row.name,
          type: row.type,
          size: row.size,
          leftOut: row.leftOut,
        }
      : { kind: row.kind, id: row.refId, title: row.name },
  );
  return found.success ? found.data : undefined;
}

/** What each of `messageIds` carried, in order, without the files' text. */
export function attachmentsOf(
  db: Db,
  messageIds: readonly number[],
): Map<number, ConversationAttachment[]> {
  const byMessage = new Map<number, ConversationAttachment[]>();
  if (messageIds.length === 0) return byMessage;
  // Not the files' text, which can be large and clients never see.
  const columns = {
    id: conversationAttachments.id,
    messageId: conversationAttachments.messageId,
    kind: conversationAttachments.kind,
    refId: conversationAttachments.refId,
    name: conversationAttachments.name,
    type: conversationAttachments.type,
    size: conversationAttachments.size,
    leftOut: conversationAttachments.leftOut,
  };
  const rows = db
    .select(columns)
    .from(conversationAttachments)
    .where(inArray(conversationAttachments.messageId, [...messageIds]))
    .orderBy(asc(conversationAttachments.id))
    .all();
  for (const row of rows) {
    const attachment = attachmentOf({ ...row, text: null });
    if (!attachment) continue;
    const list = byMessage.get(row.messageId) ?? [];
    list.push(attachment);
    byMessage.set(row.messageId, list);
  }
  return byMessage;
}

/**
 * Keeps the text read from file `fileId` of question `messageId` for later
 * questions, or marks it left out when it could not be read.
 */
export function keepFileText(
  db: Db,
  messageId: number,
  fileId: string,
  text: string | undefined,
): void {
  db.update(conversationAttachments)
    .set(text === undefined ? { leftOut: true } : { text })
    .where(
      and(
        eq(conversationAttachments.messageId, messageId),
        eq(conversationAttachments.kind, 'file'),
        eq(conversationAttachments.refId, fileId),
      ),
    )
    .run();
}

/** A file an earlier question in the conversation carried. */
export interface EarlierFile {
  messageId: number;
  id: string;
  name: string;
  type: AttachedFileType;
  /** Its text as read then; undefined for pictures and files not read. */
  text: string | undefined;
}

/** Most earlier files looked at for one question. */
const MAX_EARLIER_FILES = 30;

/**
 * Files the questions of conversation `conversationId` before message
 * `beforeId` carried, newest first: pictures, and the files whose text was
 * read.
 */
export function earlierFiles(
  db: Db,
  conversationId: string,
  beforeId: number,
): EarlierFile[] {
  const rows = db
    .select({
      messageId: conversationAttachments.messageId,
      id: conversationAttachments.refId,
      name: conversationAttachments.name,
      type: conversationAttachments.type,
      text: conversationAttachments.text,
    })
    .from(conversationAttachments)
    .innerJoin(
      conversationMessages,
      eq(conversationMessages.id, conversationAttachments.messageId),
    )
    .where(
      and(
        eq(conversationMessages.conversationId, conversationId),
        lt(conversationAttachments.messageId, beforeId),
        eq(conversationAttachments.kind, 'file'),
      ),
    )
    .orderBy(desc(conversationAttachments.id))
    .limit(MAX_EARLIER_FILES)
    .all();
  return rows.flatMap((row) =>
    row.type === 'picture' || (row.type !== null && row.text !== null)
      ? [{ ...row, type: row.type, text: row.text ?? undefined }]
      : [],
  );
}
