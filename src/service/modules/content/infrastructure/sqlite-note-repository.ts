import type {
  SqliteReadSession,
  SqliteWriteSession,
  SqliteStore,
} from '../../../infrastructure/sqlite-store.ts';
import { decodeContentRecord } from '../domain/content.ts';
import { parseNoteDocument } from '../domain/note-document.ts';
import type {
  NoteListEntry,
  NoteNotification,
  NoteRead,
  NoteSnapshot,
  NoteWrite,
} from '../application/note-contract.ts';
import type {
  NotePersistence,
  NoteReceipt,
  NoteTransaction,
} from '../application/note-operations.ts';
import type { Authorship } from '../../../attribution.ts';
import type { GroupStep } from '../../../../contracts/grouped.ts';

interface ContentRow {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  type: string;
  payload_version: number;
  payload_json: string;
  current_revision: number | null;
}

function contentRow(value: unknown): ContentRow {
  if (typeof value !== 'object' || value === null)
    throw new Error('Invalid stored note');
  const row = value as Record<string, unknown>;
  if (
    typeof row.id !== 'string' ||
    typeof row.title !== 'string' ||
    typeof row.created_at !== 'string' ||
    typeof row.updated_at !== 'string' ||
    typeof row.type !== 'string' ||
    typeof row.payload_version !== 'number' ||
    typeof row.payload_json !== 'string' ||
    (row.current_revision !== null && typeof row.current_revision !== 'number')
  )
    throw new Error('Invalid stored note');
  return row as unknown as ContentRow;
}

function decode(row: ContentRow): NoteRead {
  const content = decodeContentRecord({
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    type: row.type,
    payloadVersion: row.payload_version,
    payloadJson: row.payload_json,
  });
  if (
    content.status !== 'ready' ||
    content.item.type !== 'note' ||
    typeof row.current_revision !== 'number' ||
    !Number.isSafeInteger(row.current_revision) ||
    row.current_revision < 1
  )
    return {
      status: 'unsupported',
      reason:
        content.status === 'ready'
          ? 'Note history is unavailable'
          : 'This note uses an unsupported document format. Its stored record is preserved.',
    };
  try {
    parseNoteDocument(content.item.payload.editor);
  } catch {
    return {
      status: 'unsupported',
      reason:
        'This note uses an unsupported document format. Its stored record is preserved.',
    };
  }
  return {
    status: 'ready',
    note: {
      itemId: content.item.id,
      title: content.item.title,
      editor: content.item.payload.editor,
      revision: row.current_revision,
      createdAt: content.item.createdAt,
      updatedAt: content.item.updatedAt,
    },
  };
}

const selectContent = `SELECT c.id, c.title, c.created_at, c.updated_at, c.type,
  c.payload_version, c.payload_json, h.current_revision
  FROM content_items c LEFT JOIN note_heads h ON h.item_id = c.id`;

function read(session: SqliteReadSession, id: string): NoteRead {
  const row = session.get(`${selectContent} WHERE c.id = ?`, [id]);
  if (row === undefined) return { status: 'missing' };
  return decode(contentRow(row));
}

class Transaction implements NoteTransaction {
  private readonly session: SqliteWriteSession;
  constructor(session: SqliteWriteSession) {
    this.session = session;
  }
  receipt(actor: string, key: string): NoteReceipt | undefined {
    const row = this.session.get(
      'SELECT fingerprint, result_json FROM note_receipts WHERE actor = ? AND idempotency_key = ?',
      [actor, key],
    );
    if (row === undefined) return undefined;
    if (
      typeof row !== 'object' ||
      row === null ||
      !('fingerprint' in row) ||
      typeof row.fingerprint !== 'string' ||
      !('result_json' in row) ||
      typeof row.result_json !== 'string'
    )
      throw new Error('Invalid note receipt');
    const result: unknown = JSON.parse(row.result_json);
    if (
      typeof result !== 'object' ||
      result === null ||
      !('status' in result) ||
      result.status !== 'saved' ||
      !('sequence' in result) ||
      typeof result.sequence !== 'number' ||
      !('note' in result)
    )
      throw new Error('Invalid note receipt');
    return {
      fingerprint: row.fingerprint,
      result: result as NoteReceipt['result'],
    };
  }
  read(id: string): NoteRead {
    return read(this.session, id);
  }
  revision(id: string, revision: number): NoteSnapshot | null {
    const row = this.session.get(
      `SELECT r.title, r.payload_json, r.created_at AS updated_at,
       c.created_at FROM note_revisions r JOIN content_items c ON c.id = r.item_id
       WHERE r.item_id = ? AND r.revision = ?`,
      [id, revision],
    );
    if (row === undefined) return null;
    if (
      typeof row !== 'object' ||
      row === null ||
      !('title' in row) ||
      typeof row.title !== 'string' ||
      !('payload_json' in row) ||
      typeof row.payload_json !== 'string' ||
      !('created_at' in row) ||
      typeof row.created_at !== 'string' ||
      !('updated_at' in row) ||
      typeof row.updated_at !== 'string'
    )
      throw new Error('Invalid stored note revision');
    const decoded = decodeContentRecord({
      id,
      title: row.title,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      type: 'note',
      payloadVersion: 2,
      payloadJson: row.payload_json,
    });
    if (decoded.status !== 'ready' || decoded.item.type !== 'note') return null;
    return {
      itemId: id,
      title: decoded.item.title,
      editor: decoded.item.payload.editor,
      revision,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
  commit(
    note: NoteSnapshot,
    baseRevision: number,
    actor: string,
    changeSetId: string,
    key: string,
    fingerprint: string,
    authorship: Authorship,
    group?: GroupStep,
  ): Extract<NoteWrite, { readonly status: 'saved' }> {
    const payload = JSON.stringify({ editor: note.editor });
    if (baseRevision === 0) {
      this.session.run(
        `INSERT INTO content_items
         (id, title, created_at, updated_at, type, payload_version, payload_json)
         VALUES (?, ?, ?, ?, 'note', 2, ?)`,
        [note.itemId, note.title, note.createdAt, note.updatedAt, payload],
      );
      this.session.run('INSERT INTO note_heads VALUES (?, 1)', [note.itemId]);
    } else {
      const result = this.session.run(
        `UPDATE content_items SET title = ?, updated_at = ?, payload_json = ?
         WHERE id = ? AND type = 'note'`,
        [note.title, note.updatedAt, payload, note.itemId],
      );
      if (result.changes !== 1) throw new Error('Note update lost its target');
      const head = this.session.run(
        'UPDATE note_heads SET current_revision = ? WHERE item_id = ? AND current_revision = ?',
        [note.revision, note.itemId, baseRevision],
      );
      if (head.changes !== 1)
        throw new Error('Note revision changed during save');
    }
    this.session.run(
      'INSERT INTO note_change_sets (id,item_id,actor,occurred_at,base_revision,accepted_revision,authorship_kind,external_session_id,group_id,group_step) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        changeSetId,
        note.itemId,
        authorship.identity,
        note.updatedAt,
        baseRevision,
        note.revision,
        authorship.kind,
        authorship.externalSessionId,
        group?.id ?? null,
        group?.step ?? null,
      ],
    );
    this.session.run(
      'INSERT INTO note_revisions VALUES (?, ?, ?, ?, ?, ?, ?)',
      [
        note.itemId,
        note.revision,
        note.title,
        payload,
        authorship.identity,
        note.updatedAt,
        changeSetId,
      ],
    );
    const notification = this.session.run(
      'INSERT INTO note_outbox (item_id, revision, created_at) VALUES (?, ?, ?)',
      [note.itemId, note.revision, note.updatedAt],
    );
    const result: Extract<NoteWrite, { readonly status: 'saved' }> = {
      status: 'saved',
      note,
      sequence: Number(notification.lastInsertRowid),
    };
    this.session.run('INSERT INTO note_receipts VALUES (?, ?, ?, ?)', [
      actor,
      key,
      fingerprint,
      JSON.stringify(result),
    ]);
    return result;
  }
}

export class SqliteNoteRepository implements NotePersistence {
  private readonly store: SqliteStore;
  constructor(store: SqliteStore) {
    this.store = store;
  }
  bind(session: SqliteWriteSession): NoteTransaction {
    return new Transaction(session);
  }
  read(id: string): NoteRead {
    return this.store.read((session) => read(session, id));
  }
  list(): readonly NoteListEntry[] {
    return this.store.read((session) =>
      session
        .all(
          `${selectContent} WHERE c.type = 'note' ORDER BY c.updated_at DESC, c.id`,
        )
        .map((value) => {
          const row = contentRow(value);
          const result = decode(row);
          return result.status === 'ready'
            ? result
            : {
                status: 'unsupported',
                itemId: row.id,
                title: row.title,
                reason:
                  result.status === 'unsupported'
                    ? result.reason
                    : 'Note unavailable',
              };
        }),
    );
  }
  notifications(after: number): readonly NoteNotification[] {
    return this.store.read((session) =>
      session
        .all(
          `SELECT sequence, item_id, revision FROM note_outbox
       WHERE sequence > ? ORDER BY sequence LIMIT 1000`,
          [after],
        )
        .map((value) => {
          if (
            typeof value !== 'object' ||
            value === null ||
            !('sequence' in value) ||
            typeof value.sequence !== 'number' ||
            !('item_id' in value) ||
            typeof value.item_id !== 'string' ||
            !('revision' in value) ||
            typeof value.revision !== 'number'
          )
            throw new Error('Invalid note notification');
          return {
            sequence: value.sequence,
            itemId: value.item_id,
            revision: value.revision,
          };
        }),
    );
  }
  write<T>(action: (transaction: NoteTransaction) => T): T {
    return this.store.transaction((session) =>
      action(new Transaction(session)),
    );
  }
}
