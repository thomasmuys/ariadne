import { noteCommandSchema } from './note-contract.ts';
import {
  noteReadInputSchema,
  validationIssues,
} from '../../../../contracts/index.ts';
import type {
  NoteCommand,
  NoteListEntry,
  NoteNotification,
  NoteRead,
  NoteSnapshot,
  NoteWrite,
} from './note-contract.ts';
import { parseItemId } from '../domain/identity.ts';
import type { Authorship } from '../../../attribution.ts';

export interface NoteReceipt {
  readonly fingerprint: string;
  readonly result: Extract<
    NoteWrite,
    { readonly status: 'saved' | 'replayed' }
  >;
}
export interface NoteTransaction {
  receipt(actor: string, key: string): NoteReceipt | undefined;
  read(id: string): NoteRead;
  revision(id: string, revision: number): NoteSnapshot | null;
  commit(
    note: NoteSnapshot,
    baseRevision: number,
    actor: string,
    changeSetId: string,
    key: string,
    fingerprint: string,
    authorship: Authorship,
  ): Extract<NoteWrite, { readonly status: 'saved' }>;
}
export interface NotePersistence {
  read(id: string): NoteRead;
  list(): readonly NoteListEntry[];
  notifications(after: number): readonly NoteNotification[];
  write<T>(action: (transaction: NoteTransaction) => T): T;
}

export interface NoteAuthority {
  readonly actor: string;
  readonly authorship: Authorship;
  authorizeWrite?(command: NoteCommand): void;
  now(): string;
  uuid(): string;
  fingerprint(value: string): string;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => [key, canonical(entry)]),
    );
  return value;
}

export function createNoteOperations(
  persistence: NotePersistence,
  authority: NoteAuthority,
) {
  return {
    read(id: string): NoteRead {
      const admitted = noteReadInputSchema.safeParse(id);
      if (!admitted.success)
        return {
          status: 'invalid',
          reason: 'Invalid note ID',
          fieldErrors: validationIssues(admitted.error).map((issue) => ({
            ...issue,
            path: 'itemId',
          })),
        };
      let parsed: ReturnType<typeof parseItemId>;
      try {
        parsed = parseItemId(id);
      } catch {
        return { status: 'invalid', reason: 'Invalid note ID' };
      }
      try {
        return persistence.read(parsed);
      } catch {
        return {
          status: 'retryable',
          reason: 'The note could not be read. Retry opening it.',
        };
      }
    },
    list(): readonly NoteListEntry[] {
      return persistence.list();
    },
    notifications(after: number): readonly NoteNotification[] {
      if (!Number.isSafeInteger(after) || after < 0)
        throw new Error('Invalid notification sequence');
      return persistence.notifications(after);
    },
    execute(input: unknown): NoteWrite {
      const parsed = noteCommandSchema.safeParse(input);
      if (!parsed.success)
        return {
          status: 'invalid',
          reason: 'Invalid note command',
          fieldErrors: validationIssues(parsed.error),
        };
      const command: NoteCommand = parsed.data;
      const fingerprint = authority.fingerprint(
        JSON.stringify(canonical(command)),
      );
      try {
        return persistence.write((transaction) => {
          authority.authorizeWrite?.(command);
          const prior = transaction.receipt(
            authority.actor,
            command.idempotencyKey,
          );
          if (prior) {
            if (prior.fingerprint !== fingerprint)
              return {
                status: 'invalid',
                reason: 'This retry key belongs to a different note command',
              };
            return { ...prior.result, status: 'replayed' };
          }
          const current =
            command.kind === 'save'
              ? transaction.read(command.itemId)
              : { status: 'missing' as const };
          if (current.status === 'unsupported') return current;
          if (command.kind === 'save' && current.status === 'missing')
            return { status: 'missing', reason: 'This note no longer exists' };
          if (
            current.status === 'ready' &&
            current.note.revision !== command.expectedRevision
          )
            return {
              status: 'conflict',
              base: transaction.revision(
                current.note.itemId,
                command.expectedRevision,
              ),
              current: current.note,
            };
          const now = authority.now();
          const note: NoteSnapshot = {
            itemId:
              command.kind === 'create' ? authority.uuid() : command.itemId,
            title: command.title,
            editor: command.editor,
            revision: command.expectedRevision + 1,
            createdAt:
              current.status === 'ready' ? current.note.createdAt : now,
            updatedAt: now,
          };
          return transaction.commit(
            note,
            command.expectedRevision,
            authority.actor,
            authority.uuid(),
            command.idempotencyKey,
            fingerprint,
            authority.authorship,
          );
        });
      } catch (error) {
        if (
          error instanceof Error &&
          /database is locked|database is busy|write queue is full/i.test(
            error.message,
          )
        )
          return {
            status: 'retryable',
            reason: 'The note store is busy. Retry with the same key.',
          };
        throw error;
      }
    },
  };
}
