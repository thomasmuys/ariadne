import { z } from 'zod';
import { hasBoundedShape, uuidV4Schema } from '../../../../contracts/index.ts';
import type { ValidationIssue } from '../../../../contracts/index.ts';
import type { EditorDocument } from '../domain/editor-document.ts';
import { parseNoteDocument } from '../domain/note-document.ts';

const key = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9._:-]+$/);
const title = z.string().trim().min(1).max(200);
const noteDocument = z.unknown().transform((value, context): EditorDocument => {
  if (!hasBoundedShape(value)) {
    context.addIssue({
      code: 'custom',
      message: 'Note exceeds admission limits',
    });
    return z.NEVER;
  }
  try {
    return parseNoteDocument(value);
  } catch (error) {
    context.addIssue({
      code: 'custom',
      message: error instanceof Error ? error.message : 'Invalid note document',
    });
    return z.NEVER;
  }
});

export const noteCommandSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('create'),
    expectedRevision: z.literal(0),
    idempotencyKey: key,
    title,
    editor: noteDocument,
  }),
  z.strictObject({
    kind: z.literal('save'),
    itemId: uuidV4Schema,
    expectedRevision: z.number().int().positive(),
    idempotencyKey: key,
    title,
    editor: noteDocument,
  }),
]);

export type NoteCommand = z.output<typeof noteCommandSchema>;
export interface NoteSnapshot {
  readonly itemId: string;
  readonly title: string;
  readonly editor: EditorDocument;
  readonly revision: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}
export type NoteListEntry =
  | { readonly status: 'ready'; readonly note: NoteSnapshot }
  | {
      readonly status: 'unsupported';
      readonly itemId: string;
      readonly title: string;
      readonly reason: string;
    };
export type NoteRead =
  | { readonly status: 'ready'; readonly note: NoteSnapshot }
  | { readonly status: 'missing' }
  | {
      readonly status: 'invalid';
      readonly reason: string;
      readonly fieldErrors?: readonly ValidationIssue[];
    }
  | { readonly status: 'retryable'; readonly reason: string }
  | { readonly status: 'unsupported'; readonly reason: string };
export type NoteWrite =
  | {
      readonly status: 'saved';
      readonly note: NoteSnapshot;
      readonly sequence: number;
    }
  | {
      readonly status: 'replayed';
      readonly note: NoteSnapshot;
      readonly sequence: number;
    }
  | {
      readonly status: 'conflict';
      readonly base: NoteSnapshot | null;
      readonly current: NoteSnapshot;
    }
  | {
      readonly status: 'missing' | 'invalid' | 'unsupported' | 'retryable';
      readonly reason: string;
      readonly fieldErrors?: readonly ValidationIssue[];
    };
export interface NoteNotification {
  readonly sequence: number;
  readonly itemId: string;
  readonly revision: number;
}
